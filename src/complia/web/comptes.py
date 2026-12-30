"""Comptes : connexion avec Google et conversations enregistrées.

Clés à mettre dans .env : GOOGLE_CLIENT_ID et GOOGLE_CLIENT_SECRET. Sans elles, le site marche sans compte.
Google ne donne que le nom et l'adresse e-mail. Le navigateur ne reçoit qu'un cookie, illisible par la page ;
la base ne garde que l'empreinte de ce cookie.
"""
import base64
import hashlib
import json
import logging
import os
import secrets
import sqlite3
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import RedirectResponse, Response
from pydantic import BaseModel, Field

from complia import config
from complia.web.acces import SITES, Limite, depuis_le_site, visiteur

BASE = Path(os.getenv("COMPTES_DIR", config.ROOT / "comptes")) / "comptes.sqlite3"
GOOGLE_PAGE = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_JETON = "https://oauth2.googleapis.com/token"

JOUR = 24 * 3600
SESSION = 30 * JOUR             # durée d'une connexion
INACTIF = 365 * JOUR            # un compte inutilisé pendant un an est supprimé
CONVERSATIONS_MAX = 200         # par compte : au-delà, la plus ancienne est retirée
TAILLE_MAX = 1_000_000          # lettres par conversation
COOKIE, COOKIE_ETAT = "riskact_session", "riskact_connexion"
CHEMIN = "/api/compte"

journal = logging.getLogger("uvicorn.error")
connexions = Limite(par_heure=20, par_jour=1000)
routes = APIRouter(prefix=CHEMIN)


# ---------- Base de données ----------
@contextmanager
def _base() -> Iterator[sqlite3.Connection]:
    db = sqlite3.connect(BASE, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    try:
        with db:  # valide les changements, ou les annule en cas d'erreur
            yield db
    finally:
        db.close()


def preparer_base() -> None:
    BASE.parent.mkdir(parents=True, exist_ok=True)
    with _base() as db:
        db.executescript("""
            PRAGMA journal_mode = WAL;
            CREATE TABLE IF NOT EXISTS comptes (
                id INTEGER PRIMARY KEY AUTOINCREMENT, google TEXT UNIQUE NOT NULL,
                nom TEXT NOT NULL, email TEXT NOT NULL, vu REAL NOT NULL);
            CREATE TABLE IF NOT EXISTS sessions (
                empreinte TEXT PRIMARY KEY, fin REAL NOT NULL,
                compte INTEGER NOT NULL REFERENCES comptes ON DELETE CASCADE);
            CREATE TABLE IF NOT EXISTS conversations (
                compte INTEGER NOT NULL REFERENCES comptes ON DELETE CASCADE,
                id TEXT NOT NULL, maj REAL NOT NULL, contenu TEXT NOT NULL, PRIMARY KEY (compte, id));
        """)
        _nettoyer(db)


def _nettoyer(db: sqlite3.Connection) -> None:
    """Retire les sessions finies et les comptes inutilisés. Fait au démarrage et à chaque connexion."""
    maintenant = time.time()
    db.execute("DELETE FROM sessions WHERE fin < ?", (maintenant,))
    db.execute("DELETE FROM comptes WHERE vu < ?", (maintenant - INACTIF,))


def _empreinte(jeton: str) -> str:
    return hashlib.sha256(jeton.encode()).hexdigest()


def _lire_compte(request: Request) -> sqlite3.Row | None:
    jeton = request.cookies.get(COOKIE)
    if not jeton:
        return None
    with _base() as db:
        return db.execute(
            "SELECT c.* FROM sessions s JOIN comptes c ON c.id = s.compte WHERE s.empreinte = ? AND s.fin > ?",
            (_empreinte(jeton), time.time())).fetchone()


def connecte(request: Request) -> sqlite3.Row:
    compte = _lire_compte(request)
    if not compte:
        raise HTTPException(401, "Vous n'êtes plus connecté.")
    return compte


# ---------- Connexion avec Google ----------
def _pret() -> bool:
    return bool(os.getenv("GOOGLE_CLIENT_ID") and os.getenv("GOOGLE_CLIENT_SECRET"))


def _vers_la_page(resultat: str = "") -> RedirectResponse:
    page = f"{SITES[0]}/" if SITES else "/"
    reponse = RedirectResponse(page + (f"#{resultat}" if resultat else ""), 303)
    reponse.delete_cookie(COOKIE_ETAT, path=CHEMIN)
    return reponse


def _deposer(reponse: Response, request: Request, nom: str, valeur: str, duree: int) -> None:
    reponse.set_cookie(nom, valeur, max_age=duree, path=CHEMIN, httponly=True, samesite="lax",
                       secure=request.url.scheme == "https")


@routes.get("/connexion")
def connexion(request: Request) -> RedirectResponse:
    """Envoie la personne sur la page de Google. Le cookie prouvera, au retour, que c'est le même navigateur."""
    if not _pret() or not connexions.prendre(visiteur(request)):
        return _vers_la_page("connexion-echouee")
    etat, nonce, preuve = (secrets.token_urlsafe(32) for _ in range(3))
    defi = base64.urlsafe_b64encode(hashlib.sha256(preuve.encode()).digest()).rstrip(b"=").decode()
    reponse = RedirectResponse(GOOGLE_PAGE + "?" + urlencode({
        "client_id": os.environ["GOOGLE_CLIENT_ID"], "redirect_uri": str(request.url_for("retour")),
        "response_type": "code", "scope": "openid email profile", "prompt": "select_account",
        "state": etat, "nonce": nonce, "code_challenge": defi, "code_challenge_method": "S256",
    }), 303)
    _deposer(reponse, request, COOKIE_ETAT, f"{etat}.{nonce}.{preuve}", 600)
    return reponse


def _identite(request: Request, code: str, nonce: str, preuve: str) -> dict:
    """Échange le code contre l'identité. Elle vient directement de Google en HTTPS : sa signature est superflue."""
    r = httpx.post(GOOGLE_JETON, timeout=10, data={
        "client_id": os.environ["GOOGLE_CLIENT_ID"], "client_secret": os.environ["GOOGLE_CLIENT_SECRET"],
        "redirect_uri": str(request.url_for("retour")), "grant_type": "authorization_code",
        "code": code, "code_verifier": preuve,
    })
    if r.is_error:
        raise RuntimeError(f"Google {r.status_code} : {r.text[:200]}")
    milieu = r.json()["id_token"].split(".")[1]
    identite = json.loads(base64.urlsafe_b64decode(milieu + "=" * (-len(milieu) % 4)))
    if (identite["iss"] not in ("https://accounts.google.com", "accounts.google.com")
            or identite["aud"] != os.environ["GOOGLE_CLIENT_ID"] or identite["exp"] < time.time()
            or not secrets.compare_digest(identite.get("nonce", ""), nonce)):
        raise RuntimeError("Identité refusée")
    return identite


@routes.get("/retour", name="retour")
def retour(request: Request, code: str = "", state: str = "", error: str = "") -> RedirectResponse:
    """Google renvoie la personne ici : on crée le compte s'il n'existe pas, puis on ouvre une session."""
    morceaux = request.cookies.get(COOKIE_ETAT, "").split(".")
    if error == "access_denied":
        return _vers_la_page("connexion-annulee")
    if not code or len(morceaux) != 3 or not secrets.compare_digest(morceaux[0].encode(), state.encode()):
        return _vers_la_page("connexion-echouee")
    try:
        qui = _identite(request, code, *morceaux[1:])
        jeton, maintenant = secrets.token_urlsafe(32), time.time()
        email = qui["email"]
        with _base() as db:
            _nettoyer(db)
            compte = db.execute(
                "INSERT INTO comptes (google, nom, email, vu) VALUES (?, ?, ?, ?) ON CONFLICT (google) "
                "DO UPDATE SET nom = excluded.nom, email = excluded.email, vu = excluded.vu RETURNING id",
                (qui["sub"], qui.get("name") or email, email, maintenant)).fetchone()["id"]
            db.execute("INSERT INTO sessions (empreinte, fin, compte) VALUES (?, ?, ?)",
                       (_empreinte(jeton), maintenant + SESSION, compte))
    except Exception as e:
        journal.error("Connexion Google impossible : %s", e)
        return _vers_la_page("connexion-echouee")
    reponse = _vers_la_page()
    _deposer(reponse, request, COOKIE, jeton, SESSION)
    return reponse


# ---------- Compte ----------
@routes.get("/moi")
def moi(request: Request) -> dict:
    compte = _lire_compte(request)
    if compte:
        with _base() as db:
            db.execute("UPDATE comptes SET vu = ? WHERE id = ?", (time.time(), compte["id"]))
    return {"possible": _pret(), "compte": compte and {"nom": compte["nom"], "email": compte["email"]}}


@routes.post("/sortir", dependencies=[Depends(depuis_le_site)], status_code=204)
def sortir(request: Request) -> Response:
    with _base() as db:
        db.execute("DELETE FROM sessions WHERE empreinte = ?", (_empreinte(request.cookies.get(COOKIE, "")),))
    reponse = Response(status_code=204)
    reponse.delete_cookie(COOKIE, path=CHEMIN)
    return reponse


@routes.delete("", dependencies=[Depends(depuis_le_site)], status_code=204)
def supprimer_compte(compte: sqlite3.Row = Depends(connecte)) -> Response:
    """Efface le compte, ses sessions et ses conversations."""
    with _base() as db:
        db.execute("DELETE FROM comptes WHERE id = ?", (compte["id"],))
    reponse = Response(status_code=204)
    reponse.delete_cookie(COOKIE, path=CHEMIN)
    return reponse


# ---------- Conversations ----------
class Conversation(BaseModel):
    titre: str = Field(max_length=200)
    messages: list[dict] = Field(max_length=1000)


@routes.get("/conversations")
def lister(compte: sqlite3.Row = Depends(connecte)) -> list[dict]:
    with _base() as db:
        lignes = db.execute("SELECT id, contenu FROM conversations WHERE compte = ? ORDER BY maj DESC",
                            (compte["id"],)).fetchall()
    return [{"id": ligne["id"], **json.loads(ligne["contenu"])} for ligne in lignes]


@routes.put("/conversations/{numero}", dependencies=[Depends(depuis_le_site)], status_code=204)
def enregistrer(numero: str, conversation: Conversation, compte: sqlite3.Row = Depends(connecte)) -> None:
    contenu = conversation.model_dump_json()
    if len(numero) > 64 or len(contenu) > TAILLE_MAX:
        raise HTTPException(413, "Cette conversation est trop longue pour être enregistrée.")
    with _base() as db:
        db.execute("INSERT INTO conversations (compte, id, maj, contenu) VALUES (?, ?, ?, ?) "
                   "ON CONFLICT (compte, id) DO UPDATE SET maj = excluded.maj, contenu = excluded.contenu",
                   (compte["id"], numero, time.time(), contenu))
        db.execute("DELETE FROM conversations WHERE compte = ? AND id NOT IN "
                   "(SELECT id FROM conversations WHERE compte = ? ORDER BY maj DESC LIMIT ?)",
                   (compte["id"], compte["id"], CONVERSATIONS_MAX))


@routes.delete("/conversations/{numero}", dependencies=[Depends(depuis_le_site)], status_code=204)
def supprimer(numero: str, compte: sqlite3.Row = Depends(connecte)) -> None:
    with _base() as db:
        db.execute("DELETE FROM conversations WHERE compte = ? AND id = ?", (compte["id"], numero))

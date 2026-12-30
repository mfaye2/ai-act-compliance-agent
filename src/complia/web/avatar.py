"""Lina en vidéo : Simli fournit l'image, OpenAI fournit la voix.

Clés à mettre dans .env : OPENAI_API_KEY et SIMLI_API_KEY (SIMLI_FACE_ID est facultatif).
Les clés restent ici : le navigateur ne reçoit qu'un jeton temporaire.
Sans clé, ou quand une limite est atteinte, la page garde l'avatar dessiné.
"""
import logging
import os
import threading
import time
from uuid import uuid4

import httpx
import numpy as np
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from complia.web.acces import Limite, depuis_le_site, visiteur

VISAGE = "8b1a04c8-b548-452f-bf7f-04907ea9720f"  # « Lina », visage du catalogue Simli
DUREE_MAX = 180            # secondes de vidéo par conversation
INACTIVITE_MAX = 60        # secondes sans parole avant que Simli coupe la vidéo
APPELS_PAR_JOUR = 40       # tous visiteurs confondus ; le quota Simli est partagé avec Accessim AI
APPELS_PAR_VISITEUR = 4    # par heure
LETTRES_PAR_APPEL = 3000   # texte lu à voix haute par conversation
LETTRES_PAR_PHRASE = 500

journal = logging.getLogger("uvicorn.error")
_verrou = threading.Lock()
_limite = Limite(APPELS_PAR_VISITEUR, APPELS_PAR_JOUR)
_billets: dict[str, dict] = {}          # un billet par conversation : seul un appel en cours peut utiliser la voix


routes = APIRouter(prefix="/api/lina", dependencies=[Depends(depuis_le_site)])


def _pret() -> bool:
    return bool(os.getenv("SIMLI_API_KEY") and os.getenv("OPENAI_API_KEY"))


# OpenAI envoie du son à 24 000 Hz, Simli attend du 16 000 Hz : on filtre, puis on garde 2 points sur 3.
_DEMI = 24


def _filtre(decalage: float) -> np.ndarray:
    x = np.arange(-_DEMI + 1, _DEMI + 1) - decalage
    f = np.sinc(x * 2 / 3) * (0.5 + 0.5 * np.cos(np.pi * x / _DEMI))
    return f / f.sum()


_FILTRES = _filtre(0), _filtre(0.5)


def vers_16k(source: bytes) -> bytes:
    son = np.frombuffer(source[: len(source) // 2 * 2], dtype="<i2").astype(float)
    if not len(son):
        return b""
    total = len(son) * 2 // 3
    large = np.pad(son, (_DEMI - 1, _DEMI))
    sortie = np.empty(total)
    sortie[0::2] = np.correlate(large, _FILTRES[0], "valid")[0::3][: (total + 1) // 2]
    sortie[1::2] = np.correlate(large, _FILTRES[1], "valid")[1::3][: total // 2]
    return np.clip(np.floor(sortie + 0.5), -32768, 32767).astype("<i2").tobytes()


def _appeler(nom: str, url: str, entetes: dict, corps: dict, delai: float) -> httpx.Response:
    reponse = httpx.post(url, headers=entetes, json=corps, timeout=delai)
    if reponse.is_error:
        raise RuntimeError(f"{nom} {reponse.status_code} : {reponse.text[:300]}")
    return reponse


@routes.post("/session")
def session(request: Request) -> dict:
    """Ouvre une conversation vidéo, si les limites le permettent."""
    if not _pret():
        raise HTTPException(503, "Vidéo non configurée")
    maintenant = time.time()
    with _verrou:
        for cle in [c for c, b in _billets.items() if b["fin"] < maintenant]:
            del _billets[cle]
    appel = _limite.prendre(visiteur(request))
    if not appel:
        raise HTTPException(429, "Limite de conversations vidéo atteinte")
    try:
        jeton = _appeler(
            "Simli", "https://api.simli.ai/compose/token",
            {"x-simli-api-key": os.environ["SIMLI_API_KEY"]},
            {
                "faceId": os.getenv("SIMLI_FACE_ID") or VISAGE,
                "handleSilence": True,
                "maxSessionLength": DUREE_MAX,
                "maxIdleTime": INACTIVITE_MAX,
                # Hauteur de 768 : le portrait entier tient dans l'image. Plus petit, Simli couperait la tête.
                "streaming_width": 1366,
                "streaming_height": 768,
            }, 8,
        ).json()["session_token"]
    except Exception as e:  # un appel raté ne compte pas dans les limites
        _limite.rendre(appel)
        journal.error("Vidéo de Lina indisponible : %s", e)
        raise HTTPException(502, "Vidéo indisponible") from None
    billet = str(uuid4())
    with _verrou:
        _billets[billet] = {"fin": maintenant + DUREE_MAX + 60, "reste": LETTRES_PAR_APPEL}
    return {"jeton": jeton, "billet": billet, "duree": DUREE_MAX}


class Phrase(BaseModel):
    billet: str = Field(max_length=64)
    texte: str = Field(min_length=1, max_length=LETTRES_PAR_PHRASE)


@routes.post("/voix")
def voix(phrase: Phrase) -> Response:
    """Transforme une phrase en son, au format attendu par Simli."""
    with _verrou:
        b = _billets.get(phrase.billet)
        if not b or b["fin"] < time.time():
            raise HTTPException(403, "Conversation terminée")
        if b["reste"] < len(phrase.texte):
            raise HTTPException(429, "Limite de voix atteinte")
        b["reste"] -= len(phrase.texte)
    try:
        son = _appeler(
            "OpenAI", "https://api.openai.com/v1/audio/speech",
            {"Authorization": f"Bearer {os.environ['OPENAI_API_KEY']}"},
            {
                "model": "gpt-4o-mini-tts",
                "voice": "marin",
                "input": phrase.texte,
                "instructions": "Parle en français de France, avec une voix chaleureuse, claire "
                                "et professionnelle, à un rythme naturel.",
                "response_format": "pcm",
            }, 15,
        ).content
    except Exception as e:
        journal.error("Voix de Lina indisponible : %s", e)
        raise HTTPException(502, "Voix indisponible") from None
    return Response(vers_16k(son), media_type="application/octet-stream")

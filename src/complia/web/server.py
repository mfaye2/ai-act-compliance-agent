"""Site de chat RiskAct AI. Lancement : python lancer_site.py"""
import json
import logging
from pathlib import Path
from typing import Literal

import openai
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from complia import config
from complia.config import TEXTES
from complia.web import avatar, comptes, contrat
from complia.web.acces import SITES, Limite, depuis_le_site, visiteur
from complia.web.conversation import repondre

STATIC = Path(__file__).parent / "static"
journal = logging.getLogger("uvicorn.error")
questions = Limite(par_heure=20, par_jour=200)  # chaque question coûte du crédit OpenAI

app = FastAPI(title="RiskAct AI", docs_url=None, redoc_url=None, openapi_url=None)


class Message(BaseModel):
    id: str = Field(max_length=64)
    role: Literal["user", "assistant"]
    texte: str = Field(max_length=30_000)


class Demande(BaseModel):
    message: str = Field(min_length=1, max_length=8_000)
    historique: list[Message] = Field(default=[], max_length=12)
    action: Literal["questionnaire", "analyser"] | None = None
    lina: bool = False  # la personne parle à Lina : ajouter un résumé oral


def _message_erreur(e: Exception) -> str:
    if isinstance(e, openai.AuthenticationError):
        return ("OpenAI refuse la clé API : elle est invalide ou expirée. "
                "Mettez une nouvelle clé dans le fichier .env, puis relancez le site.")
    if isinstance(e, openai.RateLimitError):
        return ("Le quota OpenAI est atteint. Attendez une minute, "
                "ou vérifiez le crédit de votre compte OpenAI.")
    if isinstance(e, openai.APIConnectionError):
        return "OpenAI est injoignable. Vérifiez la connexion internet du serveur, puis réessayez."
    return "La réponse n'a pas pu être terminée. Le détail est dans le journal du serveur."


@app.post("/api/chat", dependencies=[Depends(depuis_le_site)])
def chat(demande: Demande, request: Request) -> StreamingResponse:
    if not questions.prendre(visiteur(request)):
        raise HTTPException(429, "La limite de questions est atteinte pour le moment. Réessayez plus tard.")
    historique = [m.model_dump() for m in demande.historique]

    def flux():
        try:
            for evenement in repondre(demande.message, historique, demande.action, demande.lina):
                yield json.dumps(evenement, ensure_ascii=False) + "\n"
            yield '{"type": "fin"}\n'
        except Exception as e:
            journal.exception("Erreur pendant une réponse")
            yield json.dumps({"type": "erreur", "message": _message_erreur(e)}, ensure_ascii=False) + "\n"

    return StreamingResponse(
        flux(), media_type="application/x-ndjson", headers={"X-Accel-Buffering": "no"}
    )


@app.get("/textes/{nom}")
def texte_officiel(nom: str) -> FileResponse:
    if nom not in TEXTES or not (config.RAW_DIR / nom).is_file():
        raise HTTPException(404)
    return FileResponse(config.RAW_DIR / nom, media_type="application/pdf", content_disposition_type="inline")


@app.middleware("http")
async def entetes(request, call_next):
    reponse = await call_next(request)
    reponse.headers["X-Content-Type-Options"] = "nosniff"
    reponse.headers["Referrer-Policy"] = "no-referrer"
    if not request.url.path.startswith("/textes/"):
        # Le reste de la protection est dans index.html : Amplify ne permet pas d'ajouter d'en-têtes.
        reponse.headers["Content-Security-Policy"] = "frame-ancestors 'none'"
        reponse.headers["Cache-Control"] = "no-store" if request.url.path.startswith(comptes.CHEMIN) else "no-cache"
    return reponse


app.include_router(avatar.routes)
app.include_router(contrat.routes)
comptes.preparer_base()
app.include_router(comptes.routes)
if STATIC.is_dir():  # absent sur Lightsail : les pages sont sur Amplify
    app.mount("/", StaticFiles(directory=STATIC, html=True), name="static")
# Ajouté en dernier, pour autoriser aussi la lecture des erreurs par les pages.
app.add_middleware(CORSMiddleware, allow_origins=SITES, allow_credentials=True,
                   allow_methods=["GET", "POST", "PUT", "DELETE"], allow_headers=["Content-Type"])

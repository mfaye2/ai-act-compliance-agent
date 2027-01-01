"""Déroule un tour de chat et envoie chaque étape au navigateur sous forme d'événements."""
import logging
from collections.abc import Iterator

from complia.agents.graph import build_graph
from complia.agents.nodes import verificateur
from complia.config import ARTICLES, TEXTES
from complia.rag.retriever import get_store
from complia.web import oral
from complia.web.agents import mettre_en_forme, pilote, repondre_general
from complia.web.blocs import QUESTIONNAIRE

graph = build_graph()

# Connexion gardée ouverte : sinon Chroma plante quand deux personnes cherchent en même temps,
# car `get_store` ouvre et ferme la base à chaque recherche.
_base = get_store()

journal = logging.getLogger("uvicorn.error")


def _sources(docs) -> list[dict]:
    return [
        {
            "n": i,
            "fichier": d.metadata["source"] if d.metadata["source"] in TEXTES else None,
            "titre": {**TEXTES, **ARTICLES}.get(d.metadata["source"], d.metadata["source"]),
            "page": d.metadata.get("page_number"),
            "article": d.metadata.get("article"),
            "version": d.metadata.get("version"),
            "lien": d.metadata.get("url"),
            "extrait": d.page_content,
        }
        for i, d in enumerate(docs, 1)
    ]


def _etape(agent: str, statut: str, detail: str = "") -> dict:
    return {"type": "etape", "agent": agent, "statut": statut, "detail": detail}


def _suivre_graphe(demande: str) -> Iterator[dict]:
    """Lance le graphe ComplIA. Renvoie l'état final (via `yield from`)."""
    etat: dict = {}
    appels: list[str] = []   # appels LLM vus dans l'agent en cours
    redaction = None         # appel dont on affiche le texte en direct

    for mode, donnees in graph.stream(
        {"question": demande}, stream_mode=["tasks", "updates", "messages"]
    ):
        if mode == "tasks" and "input" in donnees:
            appels = []
            yield _etape(donnees["name"], "en_cours")

        elif mode == "messages":
            morceau, meta = donnees
            agent = meta.get("langgraph_node")
            if morceau.id not in appels:
                appels.append(morceau.id)
            # `reponse_simple` appelle le LLM 3 fois : réécriture, reranking, puis réponse.
            a_afficher = agent == "analyste" or (
                agent == "reponse_simple" and appels.index(morceau.id) == 2
            )
            if a_afficher and morceau.text:
                if redaction != morceau.id:
                    redaction = morceau.id
                    yield {"type": "texte_debut"}
                yield {"type": "texte", "delta": morceau.text}

        elif mode == "updates":
            for agent, maj in donnees.items():
                maj = maj or {}
                etat.update(maj)
                detail = ""
                if agent == "aiguilleur":
                    detail = "analyse d'un système" if maj["type_demande"] == "analyse" else "question sur les textes"
                elif agent == "classifieur":
                    detail = maj["categorie_risque"]
                    yield {"type": "risque", **{k: maj[k] for k in ("categorie_risque", "donnees_perso", "justification")}}
                elif agent == "verificateur":
                    detail = "citations conformes" if maj["verdict"] == "ok" else "citations à revoir"
                if "documents" in maj:
                    detail = f"{len(maj['documents'])} extraits retenus"
                    yield {"type": "sources", "sources": _sources(maj["documents"])}
                yield _etape(agent, "fait", detail)

    # Le texte final du graphe fait foi, même si l'affichage en direct a manqué quelque chose.
    yield {"type": "texte_final", "texte": etat.get("reponse", "")}
    if "verdict" in etat:
        yield {"type": "verdict", "verdict": etat["verdict"]}
    return etat


def _blocs(demande: str, texte: str, formats: list[str], principal: bool) -> Iterator[dict]:
    yield _etape("mise_en_forme", "en_cours")
    blocs = mettre_en_forme(demande, texte, formats)
    yield {"type": "blocs", "principal": principal, **blocs}
    yield _etape("mise_en_forme", "fait")


def _relire(etat: dict) -> Iterator[dict]:
    """Une question simple ne passe pas par le Vérificateur du graphe : on l'appelle avant que Lina parle."""
    yield _etape("verificateur", "en_cours")
    try:
        etat["verdict"] = verificateur(etat)["verdict"]
    except Exception:  # la réponse écrite reste utile : Lina dira qu'elle n'a pas été relue
        journal.exception("Relecture impossible")
        yield _etape("verificateur", "fait", "relecture impossible")
        return
    yield {"type": "verdict", "verdict": etat["verdict"]}
    yield _etape("verificateur", "fait", "citations conformes" if etat["verdict"] == "ok" else "citations à revoir")


def _dire(texte: str) -> dict:
    return {"type": "oral", "texte": texte}


def _questionnaire(lina: bool) -> Iterator[dict]:
    yield {"type": "blocs", "principal": True, **QUESTIONNAIRE.model_dump()}
    if lina:
        yield _dire(oral.QUESTIONNAIRE)


def repondre(message: str, historique: list[dict], action: str | None = None, lina: bool = False) -> Iterator[dict]:
    """`lina` : la personne parle à Lina, il faut donc aussi un résumé oral."""
    if action == "questionnaire":
        yield from _questionnaire(lina)
        return

    if action == "analyser":  # questionnaire rempli : la description est déjà complète
        route, demande, formats = "textes", message, []
    else:
        yield _etape("pilote", "en_cours")
        choix = pilote(message, historique)
        route, demande, formats = choix.route, choix.demande or message, list(choix.formats)
        yield _etape("pilote", "fait")

    if route == "questionnaire":
        yield from _questionnaire(lina)
        return

    precedente = next(
        (m for m in reversed(historique) if m["role"] == "assistant" and m["texte"]), None
    )
    reprise = route == "reprise" and precedente is not None
    if reprise:
        yield {"type": "reprise", "id": precedente["id"]}  # le navigateur réutilise ses sources
        if formats:
            yield from _blocs(message, precedente["texte"], formats, principal=True)
            if lina:
                yield _dire(oral.REPRISE)
            return

    if reprise or route in ("general", "reprise"):
        if not reprise:
            yield {"type": "general"}  # affiche « réponse sans source »
        yield _etape("redaction", "en_cours")
        yield {"type": "texte_debut"}
        texte = ""
        for delta in repondre_general(message, historique, reprise):
            texte += delta
            yield {"type": "texte", "delta": delta}
        yield _etape("redaction", "fait")
        if lina:
            yield _dire(oral.preparer(texte, sans_texte=not reprise, reprise=reprise))
        if formats:
            yield from _blocs(demande, texte, formats, principal=True)
        return

    etat = yield from _suivre_graphe(demande)
    if lina:  # avant les tableaux : Lina parle pendant qu'ils se préparent
        if etat.get("documents") and "verdict" not in etat:
            yield from _relire(etat)
        yield _dire(oral.preparer(
            etat.get("reponse", ""), risque=etat.get("categorie_risque"), verdict=etat.get("verdict")))
    if formats:
        yield from _blocs(demande, etat["reponse"], formats, principal=True)
    elif etat.get("type_demande") == "analyse":
        # Après une analyse, un tableau des obligations complète toujours le rapport.
        yield from _blocs(
            "Tableau des obligations : obligation, ce qu'il faut faire, source",
            etat["reponse"], ["tableau"], principal=False,
        )

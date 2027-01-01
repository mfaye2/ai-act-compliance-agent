"""Agents propres au chat, placés autour du graphe ComplIA (qui n'est pas modifié).

- pilote           : lit la conversation et choisit la suite
- repondre_general : conseils hors des textes indexés, sans source
- mettre_en_forme  : transforme une réponse en tableaux, formulaires ou listes à cocher
"""
from collections.abc import Iterator
from typing import Literal

from langchain_openai import ChatOpenAI
from pydantic import BaseModel, Field

from complia import config
from complia.web.blocs import Blocs, nettoyer

Format = Literal["tableau", "formulaire", "liste"]


class Pilotage(BaseModel):
    route: Literal["textes", "reprise", "questionnaire", "general"]
    demande: str = Field(description="La demande réécrite pour être comprise sans la conversation")
    formats: list[Format] = Field(description="Formats explicitement demandés, sinon liste vide")


CONSIGNE_PILOTE = """Tu diriges un chat de conseil en conformité de l'IA. Choisis la route :
- "textes" : question sur l'AI Act, le RGPD, les recommandations de la CNIL ou le portage salarial \
(contrat, durée, rémunération, compte d'activité, garantie financière, sanctions), ou description \
d'un système d'IA à évaluer. C'est la route par défaut.
- "reprise" : l'utilisateur veut seulement présenter autrement la réponse précédente \
(en tableau, en formulaire, plus court, avec une colonne en plus), sans information nouvelle.
- "questionnaire" : il veut évaluer son système mais ne l'a pas encore décrit.
- "general" : salutation, question sur toi, ou sujet que ces textes ne couvrent pas \
(ISO 42001, NIS 2, gouvernance, sécurité, organisation interne...).

"demande" : réécris la demande en français, autonome, en y mettant les éléments utiles de la \
conversation. Garde une description de système sous forme de description et une question sous \
forme de question. N'y parle pas de format, n'ajoute aucun fait.
"formats" : seulement si l'utilisateur demande un tableau, un formulaire (ou modèle à remplir, \
registre, questionnaire) ou une liste à cocher (checklist)."""

CONSIGNE_GENERALE = """Tu es RiskAct AI, un assistant de conseil en conformité de l'IA.
Tu réponds ici sans extrait de texte officiel : reste prudent, n'invente ni numéro d'article ni \
citation, et dis ce qu'il faut vérifier. Réponds en français, clairement et brièvement, en Markdown.
Si la demande est sans rapport avec l'IA, les données, la sécurité ou la conformité, dis en une \
phrase ce que tu peux faire à la place.
Tu peux analyser un système d'IA décrit par l'utilisateur, répondre sur l'AI Act, le RGPD, les \
guides de la CNIL et les règles du portage salarial dans le Code du travail, et présenter tes réponses en tableau, en formulaire ou en liste à cocher."""

CONSIGNE_BLOCS = """Tu mets en forme une réponse de conformité, en français.
Produis uniquement ces formats : {formats}. Laisse les autres listes vides.
Règles :
- N'ajoute aucune obligation ni aucun fait absent de la réponse.
- Recopie les citations [n] telles quelles dans les cellules et les éléments concernés.
- Tableau : 2 à 5 colonnes, cellules courtes.
- Formulaire : des champs que l'utilisateur doit remplir lui-même, avec le type le plus adapté. \
Pas de citation [n] dans les labels. Tu peux ajouter les champs \
habituels de ce type de document (par exemple finalité, base légale, durée de conservation, \
mesures de sécurité, responsable, date), sans les présenter comme des obligations. \
Marque comme obligatoires les champs sans lesquels le document ne sert à rien.
- Liste à cocher : une action concrète par élément, qui commence par un verbe."""


CONSIGNE_REPRISE = """Tu es RiskAct AI. Reformule ta réponse précédente comme l'utilisateur le demande, \
en français et en Markdown. N'ajoute aucun fait et garde les citations [n] telles quelles."""


def _llm() -> ChatOpenAI:
    return ChatOpenAI(model=config.OPENAI_MODEL, reasoning_effort="low")


def _messages(historique: list[dict]) -> list[tuple[str, str]]:
    return [("human" if m["role"] == "user" else "ai", m["texte"]) for m in historique if m["texte"]]


def pilote(message: str, historique: list[dict]) -> Pilotage:
    return _llm().with_structured_output(Pilotage).invoke(
        [("system", CONSIGNE_PILOTE), *_messages(historique[-6:]), ("human", message)]
    )


def repondre_general(message: str, historique: list[dict], reprise: bool = False) -> Iterator[str]:
    consigne = CONSIGNE_REPRISE if reprise else CONSIGNE_GENERALE
    messages = [("system", consigne), *_messages(historique[-6:]), ("human", message)]
    for morceau in _llm().stream(messages):
        if morceau.text:
            yield morceau.text


def mettre_en_forme(demande: str, reponse: str, formats: list[str]) -> dict:
    blocs = _llm().with_structured_output(Blocs).invoke([
        ("system", CONSIGNE_BLOCS.format(formats=", ".join(formats))),
        ("human", f"Demande : {demande}\n\nRéponse à mettre en forme :\n{reponse}"),
    ])
    # Le LLM ajoute parfois un format qui n'était pas demandé.
    if "tableau" not in formats:
        blocs.tableaux = []
    if "formulaire" not in formats:
        blocs.formulaires = []
    if "liste" not in formats:
        blocs.listes = []
    return nettoyer(blocs)

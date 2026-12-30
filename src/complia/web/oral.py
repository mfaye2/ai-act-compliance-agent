"""Ce que Lina dit à voix haute.

Le résumé est tiré uniquement de la réponse écrite, puis contrôlé : un article, un chiffre, une date
ou une sanction absents de cette réponse le font rejeter. Le niveau de risque, les doutes et le rappel
juridique sont des phrases fixes : le LLM dit seulement si la réponse affirme ce niveau ou le nuance.
"""
import logging
import re
from typing import Literal

from langchain_openai import ChatOpenAI
from pydantic import BaseModel, Field

from complia import config

journal = logging.getLogger("uvicorn.error")
LETTRES_MAX = 420
LETTRES_COURTES = 300  # une réponse plus courte est lue telle quelle

RISQUES = {
    "interdit": ("D'après l'analyse, cet usage est interdit par l'AI Act.",
                 "L'analyse classe cet usage comme interdit par l'AI Act, mais cela reste à confirmer."),
    "haut risque": ("D'après l'analyse, ce système est à haut risque au sens de l'AI Act.",
                    "L'analyse classe ce système à haut risque au sens de l'AI Act, mais cela reste à confirmer."),
    "risque limité": ("D'après l'analyse, ce système est à risque limité au sens de l'AI Act.",
                      "L'analyse classe ce système à risque limité au sens de l'AI Act, mais cela reste à confirmer."),
    "minimal": ("D'après l'analyse, ce système est à risque minimal au sens de l'AI Act.",
                "L'analyse classe ce système à risque minimal au sens de l'AI Act, mais cela reste à confirmer."),
}
NON_TRANCHE = "L'analyse ne tranche pas le niveau de risque : lisez les explications à l'écran."
A_L_ECRAN = "Le point principal et les actions à faire sont écrits à l'écran."
DOUTE = ("Attention : le Vérificateur a un doute sur certaines citations. "
         "Comparez-les aux extraits affichés à l'écran.")
NON_RELUE = "Attention : cette réponse n'a pas pu être relue par le Vérificateur."
SANS_SOURCE = "Attention : cette réponse ne cite aucun texte officiel. Vérifiez-la avant de l'utiliser."
JURIDIQUE = "Ce n'est pas un avis juridique : pour une décision importante, consultez un professionnel."
QUESTIONNAIRE = ("J'ai besoin de mieux connaître votre système. Remplissez le questionnaire à l'écran, "
                 "puis cliquez sur « Analyser mon système ».")
REPRISE = "J'ai remis ma réponse en forme à l'écran. Les réserves de la première réponse restent valables."

class Resume(BaseModel):
    niveau: Literal["affirme", "a_confirmer", "non_tranche"] = Field(
        description="Le niveau de risque dans la réponse : affirmé sans réserve ; proposé avec une réserve "
        "ou une condition à vérifier ; absent, ou différent de celui indiqué")
    phrases: str = Field(description="Les phrases à dire")


CONSIGNE = """Tu prépares ce que Lina, une assistante IA, dira à voix haute à partir de la réponse fournie.
Écris 1 ou 2 phrases courtes, 45 mots au total au maximum : d'abord {premiere}, puis l'action à \
faire en premier, seulement si la réponse en donne une.
Règles :
- Utilise uniquement la réponse fournie. N'ajoute aucun fait, article, chiffre, date ni sanction.
- Garde les conditions et les incertitudes de la réponse : ne transforme pas « peut » en « doit ».
- N'écris ni citation [n], ni liste, ni Markdown, ni abréviation comme « art. ».
- Vouvoie la personne. Ne dis jamais que tu es avocate ou juriste.
- Si la réponse dit que l'information manque, dis-le au lieu de conclure."""

_CITATION = re.compile(r"\s*\[\d+(?:\s*[,;-]\s*\d+)*\]")
_ARTICLES = re.compile(r"\bart(?:icles?|\.)\s*((?:\d+[\w()§.]*(?:\s*(?:,|et|ou|à|-|–)\s*)?)+)", re.I)
_ANNEXES = re.compile(r"\bannexes?\s+([ivx]+|\d+)\b", re.I)
_NOMBRES = re.compile(r"\d+")
_SENSIBLES = re.compile(
    r"\b(amendes?|sanctions?|pénal\w*|prison|millions?|milliards?|vingt|trente|quarante|cinquante|soixante|"
    r"cent|mille|janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)\b", re.I)


def a_des_sources(texte: str) -> bool:
    return bool(re.search(r"\[\d+", texte))


def _reperes(texte: str) -> set[str]:
    """Tout ce que Lina ne doit pas inventer : articles, annexes, chiffres, dates, sanctions."""
    # « 35 000 » et « 35000 » sont le même nombre
    texte = re.sub(r"(?<=\d)[ \u00a0\u202f](?=\d{3}\b)", "", _CITATION.sub("", texte))
    articles = {f"article {n}" for liste in _ARTICLES.findall(texte) for n in _NOMBRES.findall(liste)}
    annexes = {f"annexe {n.lower()}" for n in _ANNEXES.findall(texte)}
    mots = {m.lower().rstrip("s") for m in _SENSIBLES.findall(texte)}
    return articles | annexes | set(_NOMBRES.findall(texte)) | mots


def fidele(resume: str, reponse: str) -> bool:
    return _reperes(resume) <= _reperes(reponse)


def _nettoyer(texte: str) -> str:
    return " ".join(re.sub(r"[*_#`|]", "", _CITATION.sub("", texte)).split())


def _courte(reponse: str) -> bool:
    """Réponse d'une ou deux phrases, sans titre, liste ni tableau."""
    return len(reponse) <= LETTRES_COURTES and not re.search(r"^\s*(?:[-*#|•]|\d+[.)])", reponse, re.M)


def _resumer(reponse: str, risque: str | None) -> str:
    """Niveau de risque, point principal et action, tirés de la réponse ; phrases fixes si le contrôle échoue."""
    if not risque and _courte(reponse):  # rien à résumer : le LLM ne ferait qu'ajouter des mots
        return _nettoyer(reponse)
    premiere = (
        "l'obligation ou la règle la plus importante. Le niveau de risque et ses réserves sont déjà dits "
        "avant toi : ne les répète pas" if risque else "la réponse à la question"
    )
    niveaux = RISQUES.get(risque)
    contexte = f"Niveau de risque indiqué : {risque}\n\n" if risque else ""
    try:
        r = ChatOpenAI(model=config.OPENAI_MODEL, reasoning_effort="low").with_structured_output(Resume).invoke([
            ("system", CONSIGNE.format(premiere=premiere)),
            ("human", f"{contexte}Réponse :\n{_CITATION.sub('', reponse)}"),
        ])
    except Exception:
        journal.exception("Résumé oral impossible")
        return f"{niveaux[1]} {A_L_ECRAN}" if niveaux else A_L_ECRAN
    debut = {"affirme": niveaux[0], "a_confirmer": niveaux[1], "non_tranche": NON_TRANCHE}[r.niveau] if niveaux else ""
    phrases = _nettoyer(r.phrases)
    if not phrases or len(phrases) > LETTRES_MAX or not fidele(phrases, reponse):
        journal.warning("Résumé oral rejeté par le contrôle")
        phrases = A_L_ECRAN
    return f"{debut} {phrases}".strip()


def preparer(reponse: str, *, risque: str | None = None, verdict: str | None = None,
             sans_texte: bool = False, reprise: bool = False) -> str:
    """Assemble ce que Lina dit. `sans_texte` : réponse générale, faite sans les textes officiels."""
    if not reponse.strip():
        return "Je n'ai pas pu répondre. Reformulez votre question."
    phrases = [_resumer(reponse, risque)]
    if reprise:
        phrases.append("Les réserves de la première réponse restent valables.")
    elif sans_texte or not a_des_sources(reponse):
        phrases.append(SANS_SOURCE)
    elif verdict == "a_refaire":
        phrases.append(DOUTE)
    elif verdict != "ok":
        phrases.append(NON_RELUE)
    if not sans_texte:
        phrases.append(JURIDIQUE)
    return " ".join(phrases)

"""Blocs riches affichés dans le chat : tableaux, formulaires, listes à cocher."""
from typing import Literal

from pydantic import BaseModel, Field


class Tableau(BaseModel):
    titre: str
    colonnes: list[str]
    lignes: list[list[str]] = Field(
        description="Une liste de cellules par ligne, dans l'ordre des colonnes"
    )


class Champ(BaseModel):
    label: str
    type: Literal["texte", "texte_long", "choix", "choix_multiple", "oui_non", "date", "nombre"]
    options: list[str] = Field(description="Pour 'choix' et 'choix_multiple', sinon liste vide")
    aide: str = Field(description="Une phrase d'aide, ou chaîne vide")
    obligatoire: bool


class Formulaire(BaseModel):
    titre: str
    description: str
    champs: list[Champ]


class ListeACocher(BaseModel):
    titre: str
    elements: list[str]


class Blocs(BaseModel):
    introduction: str = Field(description="1 ou 2 phrases qui présentent les blocs")
    tableaux: list[Tableau]
    formulaires: list[Formulaire]
    listes: list[ListeACocher]


def nettoyer(blocs: Blocs) -> dict:
    """Corrige les petites erreurs du LLM : lignes trop courtes ou trop longues, blocs vides."""
    for t in blocs.tableaux:
        n = len(t.colonnes)
        t.lignes = [(ligne + [""] * n)[:n] for ligne in t.lignes]
    for f in blocs.formulaires:
        for c in f.champs:
            if c.type in ("choix", "choix_multiple") and not c.options:
                c.type = "texte"
    blocs.tableaux = [t for t in blocs.tableaux if t.colonnes and t.lignes]
    blocs.formulaires = [f for f in blocs.formulaires if f.champs]
    blocs.listes = [liste for liste in blocs.listes if liste.elements]
    return blocs.model_dump()


def _champ(label, type="texte", options=(), aide="", obligatoire=False) -> Champ:
    return Champ(label=label, type=type, options=list(options), aide=aide, obligatoire=obligatoire)


# Questionnaire fixe : s'affiche tout de suite, sans appel au LLM.
QUESTIONNAIRE = Blocs(
    introduction="Remplissez ce que vous savez. Les agents classeront ensuite votre système "
    "et chercheront les obligations qui s'appliquent.",
    tableaux=[],
    listes=[],
    formulaires=[
        Formulaire(
            titre="Décrire mon système d'IA",
            description="",
            champs=[
                _champ("Que fait le système ?", "texte_long", obligatoire=True,
                       aide="Par exemple : il trie les CV reçus et propose une sélection."),
                _champ("Votre rôle", "choix", [
                    "Fournisseur : nous le développons",
                    "Déployeur : nous l'utilisons",
                    "Importateur ou distributeur",
                    "Je ne sais pas"], obligatoire=True),
                _champ("Domaine d'utilisation", "choix", [
                    "Recrutement et ressources humaines",
                    "Éducation et formation",
                    "Crédit, assurance ou services essentiels",
                    "Santé",
                    "Biométrie",
                    "Police, justice ou migration",
                    "Infrastructures critiques",
                    "Relation client",
                    "Autre"], obligatoire=True),
                _champ("Personnes concernées", "choix_multiple", [
                    "Clients", "Salariés", "Candidats", "Patients", "Mineurs", "Grand public"]),
                _champ("Données personnelles traitées", "choix", ["Oui", "Non", "Je ne sais pas"],
                       aide="Toute information qui se rapporte à une personne identifiable."),
                _champ("Place de l'humain dans la décision", "choix", [
                    "Le système décide seul",
                    "Le système recommande, un humain décide",
                    "Le système ne participe à aucune décision"]),
                _champ("Le système…", "choix_multiple", [
                    "dialogue directement avec des personnes",
                    "génère du texte, des images, du son ou de la vidéo",
                    "reconnaît des émotions",
                    "note ou classe des personnes"]),
            ],
        )
    ],
)

"""Configuration centrale de ComplIA."""
import os
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()

ROOT = Path(__file__).resolve().parents[2]
RAW_DIR = ROOT / "data" / "raw"
VECTORSTORE_DIR = Path(os.getenv("VECTORSTORE_DIR", ROOT / "vectorstore"))

# Les textes officiels, et eux seuls : ils sont indexés par scripts/ingest.py et ouverts depuis le site.
# Ne jamais utiliser data/raw en entier : le dossier peut contenir des fichiers personnels.
TEXTES = {
    "ai_act_consolidated_en.pdf": "AI Act, règlement (UE) 2024/1689",
    "rgpd_en.pdf": "RGPD, règlement (UE) 2016/679",
    "cnil_recommandations_ia_2024.pdf": "CNIL, recommandations IA (2024)",
    "cnil_ia_liste_de_verification_2025.pdf": "CNIL, liste de vérification IA (2025)",
}

# Textes rangés article par article (un fichier JSON chacun), avec la date de version et l'adresse officielle.
ARTICLES_DIR = ROOT / "data" / "textes"
ARTICLES = {
    "code_du_travail_portage.json": "Code du travail, portage salarial",
    "convention_portage.json": "Convention collective du portage salarial (IDCC 3219)",
}

OPENAI_MODEL = os.getenv("OPENAI_MODEL", "gpt-6.1-terra")
EMBEDDING_MODEL = os.getenv("EMBEDDING_MODEL", "text-embedding-3-small")

COLLECTION_NAME = "complia"
CHUNK_SIZE = 1200      # taille d'un morceau, en caractères
CHUNK_OVERLAP = 200    # chevauchement entre deux morceaux consécutifs
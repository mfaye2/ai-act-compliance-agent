"""Chargement des textes : PDF et articles de loi."""
import json
from collections.abc import Iterable
from pathlib import Path

from langchain_community.document_loaders import PyPDFLoader
from langchain_core.documents import Document


def load_pdfs(raw_dir: Path, noms: Iterable[str]) -> list[Document]:
    """Charge uniquement les PDF nommés : les autres fichiers du dossier ne sont jamais ouverts."""
    docs: list[Document] = []
    for nom in sorted(noms):
        pdf = raw_dir / nom
        pages = PyPDFLoader(str(pdf)).load()
        for page in pages:
            page.metadata["source"] = pdf.name
            page.metadata["page_number"] = page.metadata.get("page", 0) + 1
        print(f"  📄 {pdf.name}: {len(pages)} pages")
        docs.extend(pages)
    return docs


def reference(article: str) -> str:
    """« article 21.3 », mais « Annexe 1 » et « Chapitre V » tels quels."""
    return article if article.startswith(("Annexe", "Chapitre")) else f"article {article}"


def load_articles(dossier: Path, textes: dict[str, str]) -> list[Document]:
    """Un document par article (`textes` : fichier -> nom affiché), pour que chaque citation donne son numéro."""
    docs: list[Document] = []
    for nom, titre in sorted(textes.items()):
        articles = json.loads((dossier / nom).read_text(encoding="utf-8"))
        docs.extend(
            Document(
                page_content=f"{titre}, {reference(a['article'])}{' : ' + a['titre'] if a.get('titre') else ''}\n{a['texte']}",
                metadata={
                    "source": nom, "article": a["article"], "base": a.get("base", a["article"]),
                    "version": a["version"], "url": a["url"],
                },
            )
            for a in articles
        )
        print(f"  📄 {nom}: {len(articles)} articles")
    return docs

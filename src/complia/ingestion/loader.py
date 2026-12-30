"""Chargement des PDF."""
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
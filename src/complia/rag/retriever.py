"""Recherche multilingue avec réécriture de la question, et recherche exacte des numéros d'article."""
import re

from langchain_chroma import Chroma
from langchain_core.documents import Document
from langchain_openai import ChatOpenAI, OpenAIEmbeddings

from complia import config


def get_store() -> Chroma:
    return Chroma(
        collection_name=config.COLLECTION_NAME,
        embedding_function=OpenAIEmbeddings(model=config.EMBEDDING_MODEL),
        persist_directory=str(config.VECTORSTORE_DIR),
    )


def _cle(doc: Document) -> tuple:
    meta = doc.metadata
    return meta["source"], meta.get("article") or meta["page_number"], doc.page_content[:80]


def rewrite_query(question: str) -> str:
    """Reformule avec le vocabulaire des textes : en anglais pour l'Europe, en français pour le portage salarial."""
    llm = ChatOpenAI(model=config.OPENAI_MODEL)
    prompt = (
        "You help search the EU AI Act, the GDPR, and the French labour code and collective agreement on 'portage salarial'. "
        "If the question is about portage salarial, reply with a short FRENCH search query that uses the "
        "vocabulary of the Code du travail: the client's assignment is 'la prestation dans l'entreprise "
        "cliente', the consultant is 'le salarié porté', the commercial contract is 'contrat commercial "
        "de prestation de portage salarial', as opposed to 'contrat de travail'. "
        "Otherwise, rewrite the user's question "
        "as a short English search query that uses the vocabulary of EU legal texts "
        "(for example: 'recruitment or selection of natural persons', "
        "'high-risk AI systems', 'processing of personal data', 'lawful basis'). "
        "Reply with the search query only.\n\nQuestion: " + question
    )
    return llm.invoke(prompt).content.strip()


# « L1254-23 », « L. 1254-23 », « article l 1254-23 »
NUMERO_ARTICLE = re.compile(r"\b([LRD])[.\s]*(\d{3,4}-\d+(?:-\d+)?)", re.IGNORECASE)


# « article 21 de la convention », « article 21.3 »
NUMERO_CONVENTION = re.compile(r"\barticles?\s+(\d{1,2})(?!\d|-)", re.IGNORECASE)


def _articles(store: Chroma, filtre: dict, champ: str, numeros: list[str]) -> list[Document]:
    if not numeros:
        return []
    trouves = store.get(where={"$and": [filtre, {champ: {"$in": numeros}}]})
    docs = [
        Document(page_content=texte, metadata={**meta, "exact": True})
        for texte, meta in zip(trouves["documents"], trouves["metadatas"])
    ]
    return sorted(docs, key=lambda d: (numeros.index(d.metadata[champ]), d.metadata["article"]))


def articles_cites(store: Chroma, question: str) -> list[Document]:
    """Les articles nommés dans la question. La recherche par le sens peut rater un numéro, pas celle-ci."""
    trouves = _articles(store, {"source": "convention_portage.json"}, "base", NUMERO_CONVENTION.findall(question)) \
        if "convention" in question.lower() else []
    numeros = list(dict.fromkeys(f"{lettre.upper()}{n}" for lettre, n in NUMERO_ARTICLE.findall(question)))[:5]
    return trouves + _articles(store, {"source": "code_du_travail_portage.json"}, "article", numeros)


def multilingual_search(question: str, k: int = 4) -> tuple[str, list[Document]]:
    store = get_store()
    rewritten = rewrite_query(question)
    results = articles_cites(store, question)
    seen = {_cle(doc) for doc in results}
    for query in (question, rewritten):
        for doc in store.similarity_search(query, k=k):
            key = _cle(doc)
            if key not in seen:
                seen.add(key)
                results.append(doc)
    return rewritten, results
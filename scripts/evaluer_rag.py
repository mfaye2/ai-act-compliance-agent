"""Mesure la recherche : pour chaque question test, le bon texte est-il parmi les extraits retenus ?

Lancement : python scripts/evaluer_rag.py   (environ 40 petits appels à OpenAI)
"""
import json
import sys
from concurrent.futures import ThreadPoolExecutor

from complia.config import ROOT
from complia.rag.reranker import rerank
from complia.rag.retriever import get_store, multilingual_search

base = get_store()  # gardée ouverte pendant tout le test, sinon Chroma plante en parallèle
questions = json.loads((ROOT / "tests" / "questions_rag.json").read_text(encoding="utf-8"))


def tester(cas: dict) -> tuple[dict, int | None, list[str]]:
    _, candidats = multilingual_search(cas["question"], k=8)
    retenus = [d.metadata.get("article") or d.metadata["source"] for d in rerank(cas["question"], candidats)]
    rang = next((i for i, r in enumerate(retenus, 1) if r in cas["attendu"]), None)
    return cas, rang, retenus


with ThreadPoolExecutor(5) as groupe:
    resultats = list(groupe.map(tester, questions))

for cas, rang, retenus in resultats:
    print(f"{'✅' if rang else '❌'} rang {rang or '-'} | {cas['question']}")
    if rang != 1:
        print(f"      attendu {cas['attendu']}, obtenu {retenus}")

trouves = sum(rang is not None for _, rang, _ in resultats)
premiers = sum(rang == 1 for _, rang, _ in resultats)
print(f"\nBon texte trouvé : {trouves}/{len(resultats)}, en première position : {premiers}/{len(resultats)}")
sys.exit(trouves < len(resultats))

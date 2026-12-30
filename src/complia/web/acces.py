"""Qui peut utiliser le serveur, et combien de fois.

En ligne, les pages sont sur Amplify et ce serveur est sur Lightsail : seules les pages de RiskAct AI
peuvent l'appeler. Les compteurs sont en mémoire : ils repartent à zéro quand le serveur redémarre.
"""
import os
import threading
import time
from urllib.parse import urlsplit

from fastapi import HTTPException, Request

# Adresses des pages, séparées par des virgules. En local, les pages et le serveur ont la même adresse.
SITES = [s.strip().rstrip("/") for s in os.getenv("SITES", "").split(",") if s.strip()]
HEURE = 3600


def depuis_le_site(request: Request) -> None:
    """Empêche une autre page web de consommer les quotas."""
    origine = request.headers.get("origin")
    if origine and origine not in SITES and urlsplit(origine).netloc != request.headers.get("host"):
        raise HTTPException(403)


def visiteur(request: Request) -> str:
    return request.client.host if request.client else ""


class Limite:
    def __init__(self, par_heure: int, par_jour: int):
        """`par_heure` : pour un visiteur. `par_jour` : tous visiteurs confondus."""
        self.par_heure, self.par_jour = par_heure, par_jour
        self._appels: list[tuple[str, float]] = []
        self._verrou = threading.Lock()

    def prendre(self, qui: str) -> tuple[str, float] | None:
        """Compte un appel. Renvoie None si la limite est atteinte."""
        maintenant = time.time()
        with self._verrou:
            self._appels = [a for a in self._appels if maintenant - a[1] < 24 * HEURE]
            recents = sum(a[0] == qui and maintenant - a[1] < HEURE for a in self._appels)
            if len(self._appels) >= self.par_jour or recents >= self.par_heure:
                return None
            self._appels.append(appel := (qui, maintenant))
            return appel

    def rendre(self, appel: tuple[str, float]) -> None:
        """Un appel raté ne compte pas."""
        with self._verrou:
            if appel in self._appels:
                self._appels.remove(appel)

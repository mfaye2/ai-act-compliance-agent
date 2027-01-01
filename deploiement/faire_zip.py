"""Prépare riskact-ai-site.zip, à déposer sur Amplify : python deploiement/faire_zip.py

Lina s'ouvre avec le dessin. Avec l'accord de Simli pour la photo : python deploiement/faire_zip.py --photo
"""
import hashlib
import re
import sys
import zipfile
from pathlib import Path

RACINE = Path(__file__).resolve().parents[1]
PAGES = RACINE / "src" / "complia" / "web" / "static"
ZIP = RACINE / "riskact-ai-site.zip"
photo = "--photo" in sys.argv

page = (PAGES / "index.html").read_text(encoding="utf-8")
assert 'data-ouverture="photo"' in page or 'data-ouverture="dessin"' in page
if photo:
    page = page.replace('data-ouverture="dessin"', 'data-ouverture="photo"')
else:
    page = page.replace('data-ouverture="photo"', 'data-ouverture="dessin"')
    page = re.sub(r'<image href="lina\.jpg"[^>]*/>', "", page)  # la photo n'est pas dans ce zip

# Amplify laisse les navigateurs réutiliser d'anciens fichiers. Un numéro de version dans les adresses (app.js?v=…)
# évite de mélanger une page neuve avec un ancien script.
VERSION = hashlib.sha256(b"".join(f.read_bytes() for f in sorted(PAGES.rglob("*")) if f.is_file())).hexdigest()[:8]


def numeroter(nom: str, texte: str) -> str:
    if nom.endswith(".html"):
        return re.sub(r'((?:href|src)="(?:\.\./)?[\w-]+\.(?:css|js))"', rf'\1?v={VERSION}"', texte)
    return re.sub(r'((?:from |import\()"\./[\w-]+\.js)"', rf'\1?v={VERSION}"', texte)


with zipfile.ZipFile(ZIP, "w", zipfile.ZIP_DEFLATED) as z:
    z.writestr("index.html", numeroter("index.html", page))
    for f in sorted(PAGES.rglob("*")):
        nom = f.relative_to(PAGES).as_posix()
        if f.is_file() and nom != "index.html" and (photo or nom != "lina.jpg"):
            if f.suffix in (".html", ".js") and nom != "simli.js":  # simli.js : bibliothèque, sans import local
                z.writestr(nom, numeroter(nom, f.read_text(encoding="utf-8")))
            else:
                z.write(f, nom)

print(f"Zip prêt, Lina en {'photo' if photo else 'dessin'} à l'ouverture : {ZIP}")

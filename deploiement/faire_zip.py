"""Prépare riskact-ai-site.zip, à déposer sur Amplify : python deploiement/faire_zip.py

Lina s'ouvre avec le dessin. Avec l'accord de Simli pour la photo : python deploiement/faire_zip.py --photo
"""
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

with zipfile.ZipFile(ZIP, "w", zipfile.ZIP_DEFLATED) as z:
    z.writestr("index.html", page)
    for f in sorted(PAGES.rglob("*")):
        nom = f.relative_to(PAGES).as_posix()
        if f.is_file() and nom != "index.html" and (photo or nom != "lina.jpg"):
            z.write(f, nom)

print(f"Zip prêt, Lina en {'photo' if photo else 'dessin'} à l'ouverture : {ZIP}")

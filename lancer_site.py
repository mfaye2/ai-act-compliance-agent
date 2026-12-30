"""Lance le site de chat RiskAct AI : python lancer_site.py"""
import os
import sys
from pathlib import Path

# Le site marche même si le projet a été déplacé depuis `pip install -e .`
sys.path.insert(0, str(Path(__file__).parent / "src"))

import uvicorn  # noqa: E402

if __name__ == "__main__":
    port = int(os.getenv("PORT", "8000"))
    print(f"\n  RiskAct AI : http://127.0.0.1:{port}\n")
    uvicorn.run("complia.web.server:app", host="127.0.0.1", port=port)

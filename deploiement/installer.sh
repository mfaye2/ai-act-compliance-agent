#!/usr/bin/env bash
# Installe ou met à jour le serveur RiskAct AI. Accessim doit déjà être installé sur la machine.
# Lancer avec : sudo bash installer.sh
set -euo pipefail
cd "$(dirname "$0")"

if [ "$(id -u)" -ne 0 ]; then
  echo "Lancez cette commande : sudo bash installer.sh"
  exit 1
fi
if ! docker network inspect accessim_default >/dev/null 2>&1; then
  echo "Accessim n'est pas démarré sur cette machine. Lancez d'abord son installer.sh."
  exit 1
fi

echo "1/3  Clés"
if [ ! -s .env ]; then
  echo "Collez chaque clé puis appuyez sur Entrée. Rien ne s'affiche : c'est normal."
  read -rsp "Clé OpenAI : " openai; echo
  read -rsp "Clé Simli (Entrée pour passer) : " simli; echo
  read -rp "Adresse du site (Entrée pour https://riskact.accessimai.com) : " site
  openai="$(printf '%s' "$openai" | tr -d '[:space:]')"
  simli="$(printf '%s' "$simli" | tr -d '[:space:]')"
  site="$(printf '%s' "${site:-https://riskact.accessimai.com}" | tr -d '[:space:]')"
  if [ -z "$openai" ] || [[ "$site" != https://* ]]; then
    echo "Il faut la clé OpenAI et une adresse qui commence par https://. Relancez la commande."
    exit 1
  fi
  (umask 077; printf 'OPENAI_API_KEY=%s\nSIMLI_API_KEY=%s\nSITES=%s\n' "$openai" "$simli" "$site" > .env)
else
  echo "Déjà enregistrées. Pour les changer : sudo rm .env, puis relancez."
fi

if ! grep -q '^GOOGLE_CLIENT_ID=' .env; then
  echo "Connexion avec Google (Entrée pour la régler plus tard)."
  read -rp "Identifiant client Google : " google_id
  google_id="$(printf '%s' "$google_id" | tr -d '[:space:]')"
  if [ -n "$google_id" ]; then
    read -rsp "Code secret du client Google (rien ne s'affiche) : " google_secret; echo
    google_secret="$(printf '%s' "$google_secret" | tr -d '[:space:]')"
    printf 'GOOGLE_CLIENT_ID=%s\nGOOGLE_CLIENT_SECRET=%s\n' "$google_id" "$google_secret" >> .env
  fi
fi

echo "2/3  Préparation (quelques minutes la première fois)"
docker compose build
# Les textes officiels sont indexés une seule fois. Pour recommencer : sudo docker volume rm riskact_index
docker compose run --rm riskact sh -c '[ -f index/pret ] || { python scripts/ingest.py && touch index/pret; }'

echo "3/3  Démarrage"
docker compose up -d --remove-orphans
docker compose ps
echo
echo "Terminé."

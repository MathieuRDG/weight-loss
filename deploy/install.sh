#!/usr/bin/env bash
# =============================================================================
#  Balance — installation / mise à jour sur Debian 12/13 ou Ubuntu 22.04+
#  (conteneur LXC Proxmox, VM ou machine physique). À lancer en root :
#
#     sudo bash deploy/install.sh
#
#  Variables optionnelles (sinon valeurs par défaut / questions interactives) :
#     ANTHROPIC_API_KEY   clé API Claude (analyse photo, recettes…)
#     BALANCE_PORT        port d'écoute (défaut 8080)
#     NONINTERACTIVE=1    ne pose aucune question
#
#  Relancer le script = mise à jour : le code est remplacé, les données
#  (/var/lib/balance) et la configuration (/etc/balance/balance.env) sont conservées.
# =============================================================================
set -euo pipefail

APP_USER=balance
APP_DIR=/opt/balance
DATA_DIR=/var/lib/balance
CONF_DIR=/etc/balance
ENV_FILE="$CONF_DIR/balance.env"
SERVICE=/etc/systemd/system/balance.service
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

c_green=$'\e[32m'; c_yellow=$'\e[33m'; c_red=$'\e[31m'; c_bold=$'\e[1m'; c_off=$'\e[0m'
info() { echo "${c_green}▸${c_off} $*"; }
warn() { echo "${c_yellow}!${c_off} $*"; }
die()  { echo "${c_red}✗ $*${c_off}" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "À lancer en root (sudo bash $0)."
[ -f "$SRC_DIR/app/main.py" ] || die "Sources introuvables : lance ce script depuis le dossier du projet (deploy/install.sh)."
command -v apt-get >/dev/null || die "Système non supporté (apt-get requis : Debian/Ubuntu)."

# Fichier de variables déposé par le script Proxmox (puis supprimé)
if [ -f "$SRC_DIR/.install-env" ]; then
  # shellcheck disable=SC1091
  set -a; . "$SRC_DIR/.install-env"; set +a
  rm -f "$SRC_DIR/.install-env"
fi

interactive=1
{ [ "${NONINTERACTIVE:-0}" = "1" ] || [ ! -t 0 ]; } && interactive=0

# --- 1. Paquets système -------------------------------------------------------
info "Installation des paquets système…"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends python3 python3-venv python3-pip sqlite3 ca-certificates curl tzdata >/dev/null

PY_OK=$(python3 -c 'import sys; print(int(sys.version_info >= (3, 10)))')
[ "$PY_OK" = "1" ] || die "Python ≥ 3.10 requis (trouvé : $(python3 --version)). Utilise Debian 12+ ou Ubuntu 22.04+."

# --- 2. Utilisateur et dossiers ----------------------------------------------
if ! id "$APP_USER" >/dev/null 2>&1; then
  info "Création de l'utilisateur système « $APP_USER »…"
  useradd --system --home-dir "$DATA_DIR" --shell /usr/sbin/nologin "$APP_USER"
fi
mkdir -p "$APP_DIR" "$DATA_DIR" "$CONF_DIR"
chown "$APP_USER:$APP_USER" "$DATA_DIR"
chmod 750 "$DATA_DIR"

# --- 3. Code de l'application -------------------------------------------------
info "Copie de l'application dans $APP_DIR…"
rm -rf "$APP_DIR/app.new"
cp -a "$SRC_DIR/app" "$APP_DIR/app.new"
find "$APP_DIR/app.new" -name '__pycache__' -type d -prune -exec rm -rf {} +
rm -rf "$APP_DIR/app.old"
[ -d "$APP_DIR/app" ] && mv "$APP_DIR/app" "$APP_DIR/app.old"
mv "$APP_DIR/app.new" "$APP_DIR/app"
cp "$SRC_DIR/requirements.txt" "$APP_DIR/requirements.txt"
mkdir -p "$APP_DIR/deploy" && cp "$SRC_DIR/deploy/install.sh" "$APP_DIR/deploy/install.sh"

info "Environnement Python (venv + dépendances)…"
[ -x "$APP_DIR/.venv/bin/python" ] || python3 -m venv "$APP_DIR/.venv"
"$APP_DIR/.venv/bin/pip" install -q --upgrade pip
"$APP_DIR/.venv/bin/pip" install -q -r "$APP_DIR/requirements.txt"
rm -rf "$APP_DIR/app.old"

# --- 4. Configuration ---------------------------------------------------------
set_env() { # set_env CLE valeur  → remplace (ou ajoute) la ligne CLE=… du fichier env
  local key="$1" value="$2" tmp
  tmp=$(mktemp)
  if grep -qE "^#?[[:space:]]*${key}=" "$ENV_FILE"; then
    awk -v k="$key" -v v="$value" '!done && $0 ~ "^#?[[:space:]]*" k "=" { print k "=" v; done = 1; next } { print }' "$ENV_FILE" > "$tmp"
  else
    cat "$ENV_FILE" > "$tmp"
    echo "${key}=${value}" >> "$tmp"
  fi
  cat "$tmp" > "$ENV_FILE"
  rm -f "$tmp"
}

if [ ! -f "$ENV_FILE" ]; then
  info "Création de la configuration $ENV_FILE…"
  cat > "$ENV_FILE" <<EOF
# ==== Balance — configuration ====
# Après modification : systemctl restart balance

# Clé API Anthropic (https://console.anthropic.com) — nécessaire pour l'IA
ANTHROPIC_API_KEY=
# Modèle Claude (vision + recettes). Défaut : claude-opus-5-5
CLAUDE_MODEL=claude-opus-5-5
# Effort de réflexion : low | medium | high (low = plus rapide et moins cher)
CLAUDE_EFFORT=medium
# Nombre max d'appels IA par utilisateur et par jour (0 = illimité)
BALANCE_AI_DAILY_LIMIT=60

BALANCE_HOST=0.0.0.0
BALANCE_PORT=${BALANCE_PORT:-8080}
BALANCE_DATA_DIR=$DATA_DIR
# Inscription libre (sinon l'admin crée les comptes depuis Profil > Administration)
BALANCE_ALLOW_REGISTRATION=false
# IPs de confiance pour X-Forwarded-* (reverse proxy, cloudflared…)
BALANCE_FORWARDED_ALLOW_IPS=*
TZ=${TZ:-Europe/Paris}
EOF
fi
chown root:"$APP_USER" "$ENV_FILE"
chmod 640 "$ENV_FILE"

if [ -n "${BALANCE_PORT:-}" ]; then set_env BALANCE_PORT "$BALANCE_PORT"; fi
if [ -n "${CLAUDE_MODEL:-}" ]; then set_env CLAUDE_MODEL "$CLAUDE_MODEL"; fi
if [ -n "${ANTHROPIC_API_KEY:-}" ]; then
  set_env ANTHROPIC_API_KEY "$ANTHROPIC_API_KEY"
elif ! grep -qE '^ANTHROPIC_API_KEY=.+' "$ENV_FILE"; then
  if [ "$interactive" = "1" ]; then
    echo
    echo "${c_bold}Clé API Anthropic${c_off} (analyse photo, frigo, recettes). Laisse vide pour plus tard."
    read -r -s -p "ANTHROPIC_API_KEY : " key; echo
    if [ -n "$key" ]; then set_env ANTHROPIC_API_KEY "$key"; fi
  fi
  grep -qE '^ANTHROPIC_API_KEY=.+' "$ENV_FILE" || warn "Pas de clé API : l'IA sera désactivée. Ajoute-la dans $ENV_FILE puis : systemctl restart balance"
fi

# --- 5. Service systemd -------------------------------------------------------
info "Service systemd…"
cat > "$SERVICE" <<EOF
[Unit]
Description=Balance - assistant perte de poids
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$APP_USER
Group=$APP_USER
WorkingDirectory=$APP_DIR
EnvironmentFile=$ENV_FILE
ExecStart=$APP_DIR/.venv/bin/python -m app
Restart=on-failure
RestartSec=3
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable balance >/dev/null 2>&1
systemctl restart balance

# --- 6. Vérification ----------------------------------------------------------
PORT=$(grep -E '^BALANCE_PORT=' "$ENV_FILE" | cut -d= -f2)
PORT=${PORT:-8080}
info "Démarrage…"
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
    IP=$(hostname -I 2>/dev/null | awk '{print $1}')
    echo
    echo "${c_green}${c_bold}✓ Balance est en ligne${c_off} → http://${IP:-<ip>}:$PORT"
    echo "  Le premier compte créé devient administrateur."
    echo "  Config : $ENV_FILE   Données : $DATA_DIR   Logs : journalctl -u balance -f"
    exit 0
  fi
  sleep 1
done
journalctl -u balance -n 30 --no-pager || true
die "Le service ne répond pas sur le port $PORT (voir les logs ci-dessus)."

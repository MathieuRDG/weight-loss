#!/usr/bin/env bash
# =============================================================================
#  Balance — création d'un conteneur LXC sur Proxmox VE (à lancer sur l'HÔTE)
#
#    ./deploy/proxmox/balance-lxc.sh                 → crée un nouveau conteneur
#    ./deploy/proxmox/balance-lxc.sh update <CTID>   → met à jour un conteneur existant
#
#  Toutes les questions ont une valeur par défaut. Mode non interactif possible en
#  définissant les variables : CTID, CT_HOSTNAME, CORES, MEMORY, SWAP, DISK, STORAGE,
#  TEMPLATE_STORAGE, BRIDGE, IP (dhcp ou 192.168.1.50/24), GW, VLAN, BALANCE_PORT,
#  ANTHROPIC_API_KEY, NONINTERACTIVE=1
#
#  Le code est envoyé depuis ce dossier avec `pct push` : pas besoin que le dépôt
#  Git soit public ni accessible depuis le conteneur.
# =============================================================================
set -euo pipefail

c_green=$'\e[32m'; c_yellow=$'\e[33m'; c_red=$'\e[31m'; c_bold=$'\e[1m'; c_off=$'\e[0m'
info() { echo "${c_green}▸${c_off} $*"; }
warn() { echo "${c_yellow}!${c_off} $*"; }
die()  { echo "${c_red}✗ $*${c_off}" >&2; exit 1; }

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
[ -f "$REPO_ROOT/app/main.py" ] || die "Sources introuvables dans $REPO_ROOT."
[ "$(id -u)" -eq 0 ] || die "À lancer en root sur l'hôte Proxmox."
command -v pct >/dev/null && command -v pveam >/dev/null || die "pct/pveam introuvables : ce script s'exécute sur un hôte Proxmox VE."

interactive=1
{ [ "${NONINTERACTIVE:-0}" = "1" ] || [ ! -t 0 ]; } && interactive=0

ask() { # ask VAR "Question" défaut
  local var="$1" question="$2" default="$3" answer
  if [ -n "${!var:-}" ]; then return; fi
  if [ "$interactive" = "1" ]; then
    read -r -p "  $question [${default}] : " answer
    printf -v "$var" '%s' "${answer:-$default}"
  else
    printf -v "$var" '%s' "$default"
  fi
}

first_storage() { # premier stockage actif proposant le type de contenu demandé
  pvesm status -content "$1" 2>/dev/null | awk 'NR>1 && $3=="active" {print $1; exit}'
}

wait_network() {
  local ctid="$1"
  info "Attente du réseau dans le conteneur…"
  for _ in $(seq 1 45); do
    if pct exec "$ctid" -- sh -c 'getent hosts deb.debian.org >/dev/null 2>&1'; then return 0; fi
    sleep 2
  done
  die "Le conteneur n'a pas d'accès Internet (DNS/passerelle ?). Vérifie la configuration réseau."
}

push_and_install() {
  local ctid="$1" tmp_tar tmp_env
  tmp_tar=$(mktemp --suffix=.tar.gz)
  tmp_env=$(mktemp)
  info "Envoi du code dans le conteneur $ctid…"
  tar -C "$REPO_ROOT" --exclude=.git --exclude=data --exclude=.venv --exclude=venv \
      --exclude='__pycache__' --exclude='*.db*' -czf "$tmp_tar" .
  pct exec "$ctid" -- rm -rf /root/balance-src
  pct exec "$ctid" -- mkdir -p /root/balance-src
  pct push "$ctid" "$tmp_tar" /root/balance-src.tar.gz
  pct exec "$ctid" -- tar -xzf /root/balance-src.tar.gz -C /root/balance-src
  pct exec "$ctid" -- rm -f /root/balance-src.tar.gz
  rm -f "$tmp_tar"

  # Variables transmises via un fichier (évite d'exposer la clé dans la liste des processus)
  : > "$tmp_env"
  chmod 600 "$tmp_env"
  if [ -n "${ANTHROPIC_API_KEY:-}" ]; then printf 'ANTHROPIC_API_KEY=%q\n' "$ANTHROPIC_API_KEY" >> "$tmp_env"; fi
  if [ -n "${BALANCE_PORT:-}" ]; then printf 'BALANCE_PORT=%q\n' "$BALANCE_PORT" >> "$tmp_env"; fi
  if [ -s "$tmp_env" ]; then pct push "$ctid" "$tmp_env" /root/balance-src/.install-env --perms 600; fi
  rm -f "$tmp_env"

  info "Installation dans le conteneur (2 à 4 minutes)…"
  pct exec "$ctid" -- env LC_ALL=C.UTF-8 NONINTERACTIVE=1 bash /root/balance-src/deploy/install.sh
}

# ------------------------------------------------------------------ mise à jour
if [ "${1:-}" = "update" ]; then
  CTID="${2:-}"
  [ -n "$CTID" ] || die "Usage : $0 update <CTID>"
  pct status "$CTID" >/dev/null 2>&1 || die "Conteneur $CTID introuvable."
  if ! pct status "$CTID" | grep -q running; then pct start "$CTID"; sleep 3; fi
  wait_network "$CTID"
  unset ANTHROPIC_API_KEY BALANCE_PORT   # la configuration existante est conservée
  push_and_install "$CTID"
  echo "${c_green}${c_bold}✓ Conteneur $CTID mis à jour.${c_off}"
  exit 0
fi

# ------------------------------------------------------------------ création
echo "${c_bold}Balance — nouveau conteneur LXC${c_off}"
DEFAULT_CTID=$(pvesh get /cluster/nextid 2>/dev/null || echo 200)
DEFAULT_STORAGE=$(first_storage rootdir); DEFAULT_STORAGE=${DEFAULT_STORAGE:-local-lvm}
DEFAULT_TPL_STORAGE=$(first_storage vztmpl); DEFAULT_TPL_STORAGE=${DEFAULT_TPL_STORAGE:-local}

ask CTID "ID du conteneur" "$DEFAULT_CTID"
ask CT_HOSTNAME "Nom d'hôte" "balance"
ask CORES "Cœurs CPU" "1"
ask MEMORY "RAM (Mo)" "1024"
ask SWAP "Swap (Mo)" "512"
ask DISK "Disque (Go)" "4"
ask STORAGE "Stockage du disque" "$DEFAULT_STORAGE"
ask TEMPLATE_STORAGE "Stockage des templates" "$DEFAULT_TPL_STORAGE"
ask BRIDGE "Bridge réseau" "vmbr0"
ask IP "Adresse IP (dhcp ou CIDR, ex. 192.168.1.50/24)" "dhcp"
if [ "$IP" != "dhcp" ]; then ask GW "Passerelle" ""; fi
ask VLAN "VLAN (vide = aucun)" ""
ask BALANCE_PORT "Port de l'application" "8080"
if [ -z "${ANTHROPIC_API_KEY:-}" ] && [ "$interactive" = "1" ]; then
  read -r -s -p "  Clé API Anthropic (vide = plus tard) : " ANTHROPIC_API_KEY; echo
fi

pct status "$CTID" >/dev/null 2>&1 && die "L'ID $CTID est déjà utilisé."
[[ "$CTID" =~ ^[0-9]+$ ]] || die "ID invalide : $CTID"

info "Recherche du template Debian…"
pveam update >/dev/null 2>&1 || warn "pveam update a échoué (on continue avec la liste locale)."
TEMPLATE=$(pveam available --section system 2>/dev/null | awk '{print $2}' | grep -E '^debian-(12|13)-standard_.*_amd64\.tar\.(zst|gz|xz)$' | sort -V | tail -n1 || true)
if [ -z "$TEMPLATE" ]; then
  TEMPLATE=$(pveam list "$TEMPLATE_STORAGE" 2>/dev/null | awk '{print $1}' | sed 's|.*/||' | grep -E '^debian-(12|13)-standard' | sort -V | tail -n1 || true)
fi
[ -n "$TEMPLATE" ] || die "Aucun template Debian 12/13 trouvé."
if ! pveam list "$TEMPLATE_STORAGE" | grep -q "$TEMPLATE"; then
  info "Téléchargement de $TEMPLATE…"
  pveam download "$TEMPLATE_STORAGE" "$TEMPLATE"
fi

NET="name=eth0,bridge=$BRIDGE,ip=$IP"
if [ -n "${GW:-}" ]; then NET="$NET,gw=$GW"; fi
if [ -n "${VLAN:-}" ]; then NET="$NET,tag=$VLAN"; fi

info "Création du conteneur $CTID ($TEMPLATE)…"
pct create "$CTID" "$TEMPLATE_STORAGE:vztmpl/$TEMPLATE" \
  --hostname "$CT_HOSTNAME" \
  --cores "$CORES" --memory "$MEMORY" --swap "$SWAP" \
  --rootfs "$STORAGE:$DISK" \
  --net0 "$NET" \
  --unprivileged 1 --features nesting=1 \
  --onboot 1 --timezone host \
  --ostype debian \
  --tags balance \
  --description "Balance — assistant perte de poids (http://<ip>:$BALANCE_PORT)"

pct start "$CTID"
sleep 3
wait_network "$CTID"
push_and_install "$CTID"

CT_IP=$(pct exec "$CTID" -- hostname -I 2>/dev/null | awk '{print $1}')
echo
echo "${c_green}${c_bold}✓ Conteneur $CTID prêt${c_off} → http://${CT_IP:-<ip>}:$BALANCE_PORT"
echo "  Configuration : pct exec $CTID -- nano /etc/balance/balance.env  (puis systemctl restart balance)"
echo "  Mise à jour   : $0 update $CTID"
echo "  Pour la caméra en direct (scan code-barres) il faut du HTTPS : Cloudflare Tunnel ou « tailscale serve »."

# Balance — assistant de perte de poids auto-hébergé

Application web (PWA, pensée pour le téléphone) multi-utilisateurs pour suivre une perte de poids :
calories restantes de la journée façon Yazio, saisie des repas par **photo**, **description** ou
**code-barres**, **recettes à partir du frigo**, calcul des **quantités d'un plat** pour qu'il rentre dans
le budget, et **courbe de poids** façon bourse.

| Journal | Recettes du frigo | Envie de… | Poids |
|---|---|---|---|
| ![Journal](docs/journal.png) | ![Frigo](docs/frigo-recettes.png) | ![Envie](docs/envie.png) | ![Poids](docs/poids.png) |

<sub>Captures réalisées avec des données de démonstration.</sub>

## Fonctionnalités

- **Profil et calculs** (mémorisés en base) : métabolisme de base (Mifflin-St Jeor), dépense totale selon
  l'activité, déficit selon le rythme choisi (0,25 à 1 kg/semaine), objectif calorique avec plancher de
  sécurité (1 200 kcal femme / 1 500 kcal homme), macros (protéines g/kg, lipides %, glucides = reste),
  répartition par repas, date d'arrivée estimée. Recalcul automatique à chaque pesée.
- **Journal** : anneau « kcal restantes », mangées / brûlées, barres glucides–protéines–lipides, 4 repas
  avec objectif par repas, activités (estimation MET ou valeur de la montre), « comme hier », pesée rapide.
- **Ajouter un repas** :
  - 📷 **Photo** de l'assiette → l'IA (Claude) liste les aliments, estime les grammes et les valeurs
    nutritionnelles ; tu corriges les quantités, le calcul se met à jour en direct.
  - ✍️ **Texte** : « 150 g de riz, un filet de poulet, une cuillère d'huile ».
  - ▥ **Code-barres** : scan caméra (ou photo du code, ou saisie) → [Open Food Facts](https://world.openfoodfacts.org).
    Produit inconnu ? Photo de l'étiquette nutritionnelle → valeurs lues par l'IA, produit mémorisé.
  - Récents et ajout rapide.
- **Frigo & placards** : photos du frigo/placards → inventaire (modifiable) ; propositions de recettes selon
  le moment (petit-déj, déjeuner, dîner, collation, reste du jour) et le budget calorique restant, avec
  « J'ai envie de… » (chocolat, sucré, pâtes…), « Je ne veux pas… » et contraintes (sans four, sans cuisson,
  rapide, micro-ondes…). Recettes sauvegardables, ajout au journal en un geste.
- **Envie de…** : « Salade César pour le déjeuner » → la recette de ce plat avec les grammes de chaque
  ingrédient pour rentrer dans le budget du repas (version allégée possible), ajustable ±10 %.
- **Poids** : courbe type bourse (TradingView Lightweight Charts), périodes 1S/1M/3M/6M/1A/Tout, variation
  en kg et %, tendance lissée, ligne d'objectif, IMC, rythme réel sur 4 semaines, date d'arrivée estimée.
- **Multi-utilisateurs** : comptes séparés (le premier = admin), gestion des comptes, export JSON des données.
- **Apparence par utilisateur** (Profil → Apparence) : 10 couleurs prédéfinies ou couleur perso, fond coloré
  (ex. fond rose), mode auto / clair / sombre. Enregistré sur le compte, donc identique sur tous les appareils ;
  le contraste du texte s'ajuste automatiquement.
- **API + jeton** pour n8n / Home Assistant / raccourcis iOS (documentation Swagger sur `/api/docs`).

Les quantités et les valeurs pour 100 g viennent de l'IA, mais **tous les totaux sont recalculés côté
serveur** (arithmétique exacte) et les recettes sont **réajustées au budget** automatiquement.

## Installation

### Option 1 — Conteneur LXC sur Proxmox (recommandé)

Sur l'**hôte Proxmox** (shell du nœud, en root) :

```bash
git clone https://github.com/MathieuRDG/weight-loss.git
```

```bash
cd weight-loss && ./deploy/proxmox/balance-lxc.sh
```

(Dépôt privé : clone avec un jeton GitHub, ou copie simplement le dossier sur l'hôte avec `scp` — le script
n'a besoin que des fichiers locaux.)

Le script pose quelques questions (toutes ont une valeur par défaut) : ID, RAM (1 Go), disque (4 Go),
stockage, bridge, IP (DHCP ou fixe), VLAN, port, clé API. Il :

1. télécharge le template Debian 12/13 le plus récent (`pveam`) ;
2. crée un LXC **non privilégié** (nesting activé, démarrage auto, fuseau de l'hôte) ;
3. envoie le code avec `pct push` (le dépôt n'a pas besoin d'être public) ;
4. installe Python, un venv, l'utilisateur système `balance` et le service systemd ;
5. affiche l'URL : `http://<ip-du-ct>:8080`.

Mise à jour plus tard (code remplacé, données et configuration conservées) :

```bash
cd weight-loss && git pull && ./deploy/proxmox/balance-lxc.sh update <CTID>
```

Mode non interactif possible : `NONINTERACTIVE=1 CTID=120 IP=192.168.1.50/24 GW=192.168.1.1 ANTHROPIC_API_KEY=… ./deploy/proxmox/balance-lxc.sh`

### Option 2 — Debian / Ubuntu existant (LXC, VM, machine)

```bash
git clone https://github.com/MathieuRDG/weight-loss.git
```

```bash
cd weight-loss && sudo bash deploy/install.sh
```

Même script pour les mises à jour (`git pull` puis relancer). Debian 12+ / Ubuntu 22.04+ (Python ≥ 3.10).

### Option 3 — Docker

```bash
cp .env.example .env
```

```bash
docker compose up -d --build
```

Données dans `./data`, interface sur le port 8080.

## Configuration

LXC/VM : `/etc/balance/balance.env` puis `systemctl restart balance`. Docker : fichier `.env`.

| Variable | Défaut | Rôle |
|---|---|---|
| `ANTHROPIC_API_KEY` | — | Clé API Claude ([console.anthropic.com](https://console.anthropic.com)). Sans clé, l'app fonctionne mais sans photo/texte/frigo/recettes. |
| `CLAUDE_MODEL` | `claude-opus-5-5` | Modèle utilisé (vision + recettes). |
| `CLAUDE_EFFORT` | `medium` | Profondeur de réflexion : `low` (plus rapide, moins cher), `medium`, `high`. |
| `BALANCE_AI_DAILY_LIMIT` | `60` | Appels IA max par utilisateur et par jour (`0` = illimité). |
| `BALANCE_ALLOW_REGISTRATION` | `false` | Inscription libre. Sinon l'admin crée les comptes (Profil → Administration). Le 1er compte est toujours autorisé. |
| `BALANCE_PORT` / `BALANCE_HOST` | `8080` / `0.0.0.0` | Écoute. |
| `BALANCE_DATA_DIR` | `/var/lib/balance` | Base SQLite. |
| `BALANCE_FORWARDED_ALLOW_IPS` | `*` | IPs de confiance pour `X-Forwarded-*` (reverse proxy, cloudflared). |
| `BALANCE_COOKIE_SECURE` | `auto` | Cookie `Secure` si la requête arrive en HTTPS. |
| `BALANCE_SESSION_DAYS` | `90` | Durée de connexion. |

**Coût IA (ordre de grandeur, tarifs Anthropic de novembre 2026)** : avec `claude-opus-5-5` (4 $ / 20 $ par
million de tokens entrée/sortie), une analyse de photo coûte environ 0,03 à 0,08 $ et une proposition de
3 recettes 0,08 à 0,20 $ (la réflexion du modèle est facturée en sortie). `CLAUDE_EFFORT=low` réduit
nettement la sortie ; `CLAUDE_MODEL=claude-sonnet-5-5` divise le prix par deux ;
`claude-haiku-5-5` est ~40× moins cher mais moins précis sur l'estimation des portions.

## HTTPS, caméra et installation sur le téléphone

Le **scan de code-barres en direct** utilise la caméra, que les navigateurs n'autorisent qu'en **HTTPS**.
En HTTP simple, tout le reste fonctionne (photo du repas, photo du code-barres, saisie du code).

- **Cloudflare Tunnel** (cloudflared) : ajoute un *Public Hostname* `balance.ton-domaine.fr` → `http://<ip-du-ct>:8080`.
  Comme l'app est alors exposée sur Internet, garde `BALANCE_ALLOW_REGISTRATION=false` (et ajoute
  éventuellement Cloudflare Access devant).
- **Tailscale** : dans le conteneur, `tailscale serve --bg 8080` donne `https://balance.<tailnet>.ts.net`,
  accessible uniquement depuis ton tailnet (dans un LXC non privilégié, Tailscale a besoin de l'accès à
  `/dev/net/tun`).

Puis sur le téléphone : *Partager → Sur l'écran d'accueil* (iOS) ou *Installer l'application* (Android).

## Automatisations (n8n, Home Assistant…)

Profil → **Automatisations** → *Générer un jeton*. Chaque requête porte `Authorization: Bearer <jeton>`.

```bash
curl -X POST https://balance.exemple.fr/api/weights -H "Authorization: Bearer bal_xxx" -H "Content-Type: application/json" -d '{"date":"2026-11-14","weight_kg":82.4}'
```

Principaux points d'entrée (détail et essai dans `/api/docs`) :

| Méthode | Route | Usage |
|---|---|---|
| `GET` | `/api/day/{date}` | Bilan du jour : objectifs, mangé, restant, repas, budgets par moment |
| `POST` | `/api/entries` | Ajouter un aliment (`kcal` direct, ou `quantity_g` + valeurs `*_100g`) |
| `POST` | `/api/weights` | Ajouter / remplacer la pesée d'un jour |
| `GET` | `/api/weights` | Historique, tendance lissée, statistiques |
| `POST` | `/api/activities` | Activité (`type` + `duration_min`, ou `kcal`) |
| `POST` | `/api/ai/meal` | Analyse d'un repas (`image` en data-URL et/ou `text`) |
| `POST` | `/api/ai/dish` | Quantités d'un plat pour un moment et un budget |
| `GET` | `/api/export` | Export complet de tes données |

Exemple n8n : un *Schedule Trigger* à 21 h → `GET /api/day/{{$today}}` → message Telegram
« Il te reste X kcal, Y g de protéines ».

## Sauvegarde

Tout est dans un seul fichier SQLite (`/var/lib/balance/balance.db`). Les sauvegardes `vzdump` du
conteneur suffisent ; pour une copie à chaud cohérente :

```bash
sqlite3 /var/lib/balance/balance.db ".backup '/root/balance-$(date +%F).db'"
```

## Détail des calculs

- **Métabolisme de base** (Mifflin-St Jeor) : `10 × poids + 6,25 × taille − 5 × âge + 5` (homme) ou `− 161` (femme).
- **Dépense totale** = métabolisme × facteur d'activité (1,2 / 1,375 / 1,55 / 1,725 / 1,9). Le sport saisi
  dans le journal s'ajoute au budget du jour (calories *nettes* : (MET − 1) × poids × durée), désactivable.
- **Déficit** = rythme (kg/semaine) × 7 700 / 7 kcal par jour, limité par le plancher de sécurité ; alerte
  si le déficit dépasse 25 % de la dépense.
- **Protéines** = g/kg (1,8 par défaut) × poids plafonné à IMC 25 ; **lipides** = % des calories ; **glucides** = le reste.
- **Tendance du poids** : moyenne mobile exponentielle (10 %/jour), comme le « Hacker's Diet ».

Ces estimations ne remplacent pas un avis médical.

## Architecture

- Backend : Python 3.10+, FastAPI, SQLite (WAL), sessions par cookie HttpOnly + jetons d'API hachés,
  mots de passe scrypt, limitation des tentatives de connexion, en-têtes CSP.
- IA : SDK `anthropic` (sorties JSON structurées par schéma, repli serveur automatique en cas de refus du modèle).
- Frontend : HTML/CSS/JS natifs (modules ES, aucune étape de build), mode sombre automatique.
- Bibliothèques incluses (`app/static/vendor`) : TradingView Lightweight Charts 5.2.1 et ZXing 0.23.0 (Apache-2.0).
- Données produits : Open Food Facts (licence ODbL).

```
app/            backend FastAPI + interface web (app/static)
deploy/         install.sh (Debian/Ubuntu) et proxmox/balance-lxc.sh (hôte Proxmox)
tests/          tests pytest (calculs + API, IA simulée)
```

## Développement

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
```

```bash
.venv/bin/python -m pytest -q
```

```bash
BALANCE_DATA_DIR=./data BALANCE_ALLOW_REGISTRATION=true .venv/bin/python -m app
```

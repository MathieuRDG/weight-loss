// Client HTTP minimal pour l'API Balance
export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const FIELD_NAMES = {
  username: 'Identifiant', password: 'Mot de passe', new_password: 'Nouveau mot de passe',
  height_cm: 'Taille', start_weight_kg: 'Poids actuel', goal_weight_kg: 'Poids objectif',
  birth_date: 'Date de naissance', weight_kg: 'Poids', kcal: 'Calories', quantity_g: 'Quantité',
  name: 'Nom', dish: 'Plat', custom_kcal: 'Objectif personnalisé', protein_g_per_kg: 'Protéines',
  fat_pct: 'Lipides', images: 'Photos', image: 'Photo', barcode: 'Code-barres',
};

function translate(msg) {
  return String(msg)
    .replace(/^Value error, /, '')
    .replace(/Input should be greater than or equal to/, 'doit être ≥')
    .replace(/Input should be less than or equal to/, 'doit être ≤')
    .replace(/Input should be greater than/, 'doit être >')
    .replace(/String should have at least (\d+) characters?/, 'au moins $1 caractères')
    .replace(/String should have at most (\d+) characters?/, '$1 caractères maximum')
    .replace(/Field required/, 'champ requis')
    .replace(/Input should be a valid number.*/, 'nombre invalide')
    .replace(/Input should be a valid date.*/, 'date invalide');
}

function errorMessage(data, status) {
  if (data && data.detail) {
    if (typeof data.detail === 'string') return data.detail;
    if (Array.isArray(data.detail)) {
      return data.detail
        .map((d) => {
          const field = (d.loc || []).filter((x) => typeof x === 'string').slice(-1)[0];
          return `${FIELD_NAMES[field] || field || 'Valeur'} : ${translate(d.msg)}`;
        })
        .join('\n');
    }
  }
  if (status === 413) return 'Envoi trop volumineux.';
  if (status >= 500) return `Erreur serveur (${status}).`;
  return `Erreur ${status}`;
}

export async function api(path, { method = 'GET', body, signal } = {}) {
  const opts = { method, headers: {}, credentials: 'same-origin', signal };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch('/api' + path, opts);
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new ApiError('Serveur injoignable. Vérifie ta connexion.', 0);
  }
  const text = await res.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = null; }
  }
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/auth/')) {
      window.dispatchEvent(new CustomEvent('balance:unauthorized'));
    }
    throw new ApiError(errorMessage(data, res.status), res.status);
  }
  return data;
}

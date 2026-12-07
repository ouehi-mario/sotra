// Jeton d'appareil pour les outils (simulateur, agents, trace) : comme l'app, ils demandent un jeton
// signé au serveur. Si l'identifiant est déjà pris (outil relancé), on en tire un autre, même préfixe.
import crypto from 'node:crypto';

/**
 * @param {string} url adresse du serveur
 * @param {string} id identifiant souhaité (« sim-… », « agent-… », « trace-… »)
 * @returns {Promise<{ id: string, token: string }>}
 */
export async function session(url, id) {
  for (let i = 0; i < 3; i++) {
    const tryId = i ? `${id}-${crypto.randomBytes(3).toString('hex')}` : id;
    const res = await fetch(`${url.replace(/\/$/, '')}/api/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: tryId })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.token) return { id: tryId, token: data.token };
    if (res.status !== 409) throw new Error(data.error || `HTTP ${res.status}`);
  }
  throw new Error('Pas de jeton pour cet outil');
}

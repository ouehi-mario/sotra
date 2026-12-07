// --- Identité de l'appareil -----------------------------------------------------
// Un identifiant anonyme (gardé sur le téléphone) et un jeton signé remis par le serveur : le jeton
// accompagne chaque requête. Si le serveur ne le reconnaît plus (base effacée), on en redemande un.
const ls = {
  get(k) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* stockage indisponible */ } }
};
const freshId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}${Math.random()}`.replace('.', '')).replace(/[^a-zA-Z0-9-]/g, '');
export function deviceId() {
  let id = ls.get('gb_uid');
  if (!id) { id = freshId(); ls.set('gb_uid', id); }
  return id;
}
let token = ls.get('gb_token');
let pending = null;
const listeners = new Set();
/** Appelé à chaque nouveau jeton (et nouvel identifiant si l'ancien était déjà pris). */
export const onSession = (f) => { listeners.add(f); return () => listeners.delete(f); };
export const sessionToken = () => token;
const authHeader = () => (token ? { Authorization: `Bearer ${token}` } : {});

/** Jeton de l'appareil (demandé au serveur si besoin). */
export function ensureSession(force = false) {
  if (token && !force) return Promise.resolve(token);
  pending ??= (async () => {
    for (let i = 0; i < 3; i++) {
      const id = deviceId();
      const res = await fetch('/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify({ id }) });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.token) {
        token = data.token;
        ls.set('gb_token', token);
        listeners.forEach((f) => f({ id, token, user: data.user }));
        return token;
      }
      // identifiant déjà réclamé par un autre appareil : on en prend un neuf
      if (res.status === 409) { ls.set('gb_uid', freshId()); token = null; continue; }
      throw new Error(data.error || `Erreur ${res.status}`);
    }
    throw new Error('Session impossible');
  })().finally(() => { pending = null; });
  return pending;
}

async function request(method, url, body, retry = true) {
  const res = await fetch(url, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...authHeader() },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.session && retry) {
    await ensureSession(true);
    return request(method, url, body, false);
  }
  if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
  return data;
}

export const api = {
  network: () => request('GET', '/api/network'),
  health: () => request('GET', '/api/health'),
  arrivals: (stopId, lineId) => request('GET', `/api/stops/${encodeURIComponent(stopId)}/arrivals${lineId ? `?line=${encodeURIComponent(lineId)}` : ''}`),
  /** Le prochain bus de chaque ligne à cet arrêt. */
  nextPerLine: (stopId) => request('GET', `/api/stops/${encodeURIComponent(stopId)}/arrivals?each=1`),
  lineStatus: (lineId, dir) => request('GET', `/api/lines/${encodeURIComponent(lineId)}/status?dir=${dir}`),
  itinerary: (from, to, at) => request('GET', `/api/itinerary?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}${at ? `&at=${at}` : ''}`),
  report: (body) => request('POST', '/api/reports', body),
  detectLine: (trace) => request('POST', '/api/detect-line', { trace }),
  vote: (id, body) => request('POST', `/api/reports/${encodeURIComponent(id)}/vote`, body),
  saveUser: (body) => request('POST', '/api/users', body),
  user: (id) => request('GET', `/api/users/${encodeURIComponent(id)}`),
  favorites: (id, favorites) => request('PUT', `/api/users/${encodeURIComponent(id)}/favorites`, { favorites }),
  rewards: () => request('GET', '/api/rewards'),
  redeem: (body) => request('POST', '/api/rewards/redeem', body),
  chat: (body) => request('POST', '/api/chat', body)
};

/**
 * Assistant en flux : onDelta reçoit le texte au fur et à mesure, la promesse renvoie la réponse finale
 * ({ reply, card, source }). signal permet d'abandonner (délai dépassé, écran quitté).
 */
export async function chatStream(body, { onDelta, signal } = {}) {
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...authHeader() },
    body: JSON.stringify({ ...body, stream: true }),
    signal
  });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Erreur ${res.status}`);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let final = null;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const event = block.match(/^event: (.+)$/m)?.[1];
      const data = block.match(/^data: (.+)$/m)?.[1];
      if (!data) continue;
      const json = JSON.parse(data);
      if (event === 'delta') onDelta?.(json.t);
      else if (event === 'done') final = json;
    }
  }
  if (!final) throw new Error('Réponse interrompue');
  return final;
}

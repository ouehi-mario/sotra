async function request(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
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
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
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

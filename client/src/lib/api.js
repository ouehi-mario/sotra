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
  arrivals: (stopId) => request('GET', `/api/stops/${encodeURIComponent(stopId)}/arrivals`),
  lineStatus: (lineId, dir) => request('GET', `/api/lines/${encodeURIComponent(lineId)}/status?dir=${dir}`),
  itinerary: (from, to) => request('GET', `/api/itinerary?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
  report: (body) => request('POST', '/api/reports', body),
  vote: (id, body) => request('POST', `/api/reports/${encodeURIComponent(id)}/vote`, body),
  saveUser: (body) => request('POST', '/api/users', body),
  user: (id) => request('GET', `/api/users/${encodeURIComponent(id)}`),
  favorites: (id, favorites) => request('PUT', `/api/users/${encodeURIComponent(id)}/favorites`, { favorites }),
  rewards: () => request('GET', '/api/rewards'),
  redeem: (body) => request('POST', '/api/rewards/redeem', body),
  chat: (body) => request('POST', '/api/chat', body)
};

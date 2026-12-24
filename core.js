// Pure logic without DOM or browser APIs, covered by tests/core.test.mjs.

/** How close (in metres) you must be, and how precise the GPS fix must be. */
export const CHECKIN_RADIUS = 100;
export const MAX_ACCURACY = 100;

export function distance(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Decide whether a GPS fix is good enough to collect a stamp: 'ok' | 'far' | 'inaccurate'. */
export function checkIn(stamp, fix) {
  const metres = distance(stamp, fix);
  if (metres - fix.accuracy > CHECKIN_RADIUS) return { result: 'far', metres };
  if (fix.accuracy > MAX_ACCURACY) return { result: 'inaccurate', metres };
  return { result: metres <= CHECKIN_RADIUS ? 'ok' : 'far', metres };
}

export function formatDistance(metres) {
  if (metres < 995) return `${Math.round(metres / 10) * 10} m`;
  const km = metres / 1000;
  const digits = km < 9.95 ? 1 : 0;
  return `${km.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits })} km`;
}

const fold = (text) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ß/g, 'ss');

/** Filter by text and collection state; sort by distance when a position is known. */
export function selectStamps(stamps, collected, { query = '', state = 'all', position = null } = {}) {
  const needle = fold(query.trim());
  const hits = stamps.filter((s) => {
    if (state === 'open' && collected[s.id]) return false;
    if (state === 'done' && !collected[s.id]) return false;
    if (!needle) return true;
    if (/^\d+$/.test(needle)) return String(s.number ?? '').startsWith(needle) || fold(s.name).includes(needle);
    return fold(s.name).includes(needle);
  });
  if (!position) return hits;
  return hits
    .map((s) => [distance(s, position), s])
    .sort((a, b) => a[0] - b[0])
    .map(([, s]) => s);
}

export function createBackup(collected, now = new Date()) {
  return JSON.stringify({ app: 'stempel-app', version: 1, exported: now.toISOString(), collected }, null, 2);
}

/** Read a backup file. Throws if it is not one, so existing stamps are never touched by a bad file. */
export function parseBackup(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Die Datei ist kein gültiges Stempel-Backup.');
  }
  if (data?.app !== 'stempel-app' || typeof data.collected !== 'object' || !data.collected) {
    throw new Error('Die Datei ist kein gültiges Stempel-Backup.');
  }
  if (data.version !== 1) throw new Error('Das Backup stammt aus einer neueren Version der App.');
  return cleanCollected(data.collected);
}

export function cleanCollected(raw) {
  const clean = {};
  for (const [id, entry] of Object.entries(raw ?? {})) {
    if (!/^[tn]-\d+$/.test(id) || Number.isNaN(Date.parse(entry?.at))) continue;
    clean[id] = { at: new Date(entry.at).toISOString() };
  }
  return clean;
}

/** Combine two collections. If both hold a stamp, the earlier visit wins. */
export function mergeCollected(a, b) {
  const merged = { ...a };
  for (const [id, entry] of Object.entries(b)) {
    if (!merged[id] || entry.at < merged[id].at) merged[id] = entry;
  }
  return merged;
}

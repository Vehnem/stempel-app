import * as L from './vendor/leaflet.js';
import {
  checkIn, cleanCollected, createBackup, distance, formatDistance, mergeCollected, parseBackup, selectStamps,
} from './core.js';

const STORE = 'stempel-app.collected';
const VIEWS = ['karte', 'liste', 'heft'];
const $ = (id) => document.getElementById(id);
const wide = matchMedia('(min-width: 860px)');

/** Build an element. Strings become text nodes, so names from OSM can never inject markup. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key in node && typeof value !== 'string') node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.filter((c) => c != null));
  return node;
}

let stamps = [];
let byId = new Map();
let collected = load();
let position = null;      // latest GPS fix: { lat, lon, accuracy }
let listedFrom = null;    // position the list was last sorted by
let filter = { query: '', state: 'all' };
let openId = null;
let openedInApp = false;  // whether closing the sheet may go back in history

function load() {
  try {
    return cleanCollected(JSON.parse(localStorage.getItem(STORE) ?? '{}'));
  } catch {
    return {};
  }
}

/** Persist first, then update memory: the app never shows a stamp that was not saved. */
function save(next) {
  localStorage.setItem(STORE, JSON.stringify(next));
  collected = next;
  navigator.storage?.persist?.().catch(() => {});
}

// ---------- Map ----------

const map = L.map('map', { zoomControl: false }).setView([50.9, 11.0], 8);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  crossOrigin: true,
  attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);
const markers = new Map();
let me = null;

function addMarkers() {
  for (const s of stamps) {
    const label = el('span', {}, s.number ? String(s.number) : '★');
    const icon = L.divIcon({ className: 'pin', html: label, iconSize: [32, 32] });
    // The list is the keyboard route; 433 tab stops on the map would be a trap.
    const marker = L.marker([s.lat, s.lon], { icon, keyboard: false, title: s.name })
      .on('click', () => openStamp(s.id))
      .addTo(map);
    markers.set(s.id, marker);
  }
  map.fitBounds(stamps.map((s) => [s.lat, s.lon]), { padding: [16, 16], animate: false });
  updateMarkers();
}

function updateMarkers() {
  for (const [id, marker] of markers) {
    const node = marker.getElement();
    node.classList.toggle('done', Boolean(collected[id]));
    node.classList.toggle('active', id === openId);
    marker.setZIndexOffset(id === openId ? 1000 : 0);
  }
}

const updateZoom = () => $('map').classList.toggle('near', map.getZoom() >= 12);
map.on('zoomend', updateZoom);
new ResizeObserver(() => map.invalidateSize()).observe($('map'));

function showMe() {
  const at = [position.lat, position.lon];
  if (!me) {
    me = {
      dot: L.marker(at, { icon: L.divIcon({ className: 'me', iconSize: [18, 18] }), interactive: false, keyboard: false, zIndexOffset: 2000 }).addTo(map),
      halo: L.circle(at, { radius: position.accuracy, stroke: false, fillColor: '#0a72d8', fillOpacity: 0.15, interactive: false }).addTo(map),
    };
  }
  me.dot.setLatLng(at);
  me.halo.setLatLng(at).setRadius(position.accuracy);
}

// ---------- Location ----------

let watching = null;      // id of the background watch
let following = false;    // whether the dot should keep moving
let locating = 0;         // running locate() calls

function gotFix({ coords }) {
  position = { lat: coords.latitude, lon: coords.longitude, accuracy: coords.accuracy };
  showMe();
  if (!listedFrom || distance(listedFrom, position) > 100) renderList();
  const far = document.querySelector('#detail .far');
  if (far && openId) far.textContent = distanceText(byId.get(openId));
  return position;
}

const LOCATION_ERRORS = {
  1: 'Kein Zugriff auf deinen Standort. Erlaube ihn in den Einstellungen des Browsers und versuche es erneut.',
  2: 'Dein Standort ist gerade nicht verfügbar. Prüfe, ob GPS eingeschaltet ist.',
  3: 'Kein GPS-Signal gefunden. Geh ein Stück ins Freie und versuche es erneut.',
};
const locationError = (code) => Object.assign(new Error(LOCATION_ERRORS[code]), { code });

/**
 * Watch the position until `accept` is satisfied. After `patience` ms the most precise fix wins,
 * because the first fixes in a forest are often hundreds of metres off.
 * The background watch pauses meanwhile: beside it, a second watch may never get a fix.
 */
function locate(accept, patience = 15000) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(locationError(2));
    let best = null;
    locating += 1;
    pause();
    const finish = (action, value) => {
      clearTimeout(timer);
      navigator.geolocation.clearWatch(id);
      locating -= 1;
      follow();
      action(value);
    };
    const timer = setTimeout(() => (best ? finish(resolve, best) : finish(reject, locationError(3))), patience);
    const id = navigator.geolocation.watchPosition((raw) => {
      const fix = gotFix(raw);
      if (!best || fix.accuracy < best.accuracy) best = fix;
      if (accept(fix)) finish(resolve, fix);
    }, (error) => {
      if (error.code === 1) finish(reject, locationError(1));
      // Other errors can be temporary; the timer decides.
    }, { enableHighAccuracy: true, maximumAge: 0 });
  });
}

/** Keep the dot on the map moving. Paused in the background to spare the battery. */
function follow() {
  if (!following || locating || watching !== null || document.hidden || !navigator.geolocation) return;
  watching = navigator.geolocation.watchPosition(gotFix, () => {}, { enableHighAccuracy: true, maximumAge: 5000 });
}
function pause() {
  if (watching !== null) navigator.geolocation.clearWatch(watching);
  watching = null;
}
document.addEventListener('visibilitychange', () => (document.hidden ? pause() : follow()));

$('locate').addEventListener('click', async () => {
  const button = $('locate');
  if (button.getAttribute('aria-busy') === 'true') return;
  button.setAttribute('aria-busy', 'true');
  try {
    const fix = position ?? await locate(() => true);
    following = true;
    follow();
    map.setView([fix.lat, fix.lon], Math.max(map.getZoom(), 13));
  } catch (error) {
    alert(error.message);
  } finally {
    button.removeAttribute('aria-busy');
  }
});

// ---------- Shared pieces ----------

const dateLong = new Intl.DateTimeFormat('de-DE', { dateStyle: 'long' });
const dateShort = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' });

const distanceText = (s) => (position ? `${formatDistance(distance(s, position))} entfernt` : '');

function stampMark(s, withDate = false) {
  const entry = collected[s.id];
  const mark = el('span', { class: entry ? 'stamp done' : 'stamp' }, s.number ? String(s.number) : '★');
  if (entry) {
    // Every impression sits a little differently, but always the same for one stamp.
    const seed = s.number ?? Math.round(s.lat * 1e4);
    mark.style.setProperty('--tilt', `${((seed * 37) % 29) - 14}deg`);
    if (withDate) mark.append(el('small', {}, dateShort.format(new Date(entry.at))));
  }
  return mark;
}

// ---------- List ----------

function renderList() {
  listedFrom = position;
  const hits = selectStamps(stamps, collected, { ...filter, position });
  $('count').textContent = `${hits.length} ${hits.length === 1 ? 'Stempelstelle' : 'Stempelstellen'}${position ? ', nächste zuerst' : ''}`;
  $('rows').replaceChildren(...hits.map((s) => el('li', {},
    el('a', { href: `#stempel/${s.id}` },
      stampMark(s),
      el('span', {}, s.name),
      el('span', { class: 'far' }, position ? formatDistance(distance(s, position)) : '')))));
  if (!hits.length) {
    const text = filter.state === 'done' && !filter.query
      ? 'Noch kein Stempel. Öffne vor Ort eine Stempelstelle und tippe auf „Stempeln“.'
      : 'Keine Stempelstelle gefunden. Ändere die Suche oder den Filter.';
    $('rows').append(el('li', { class: 'empty' }, text));
  }
}

$('search').addEventListener('input', (event) => {
  filter.query = event.target.value;
  renderList();
});
document.querySelector('.segmented').addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  filter.state = button.dataset.state;
  for (const b of button.parentElement.children) b.setAttribute('aria-pressed', String(b === button));
  renderList();
});

// ---------- Booklet ----------

function renderBooklet() {
  const done = stamps.filter((s) => collected[s.id]).length;
  $('done').textContent = done;
  $('total').textContent = `von ${stamps.length} Stempeln`;
  $('bar').max = stamps.length;
  $('bar').value = done;

  const pages = new Map();
  for (const s of stamps) {
    const start = Math.floor((s.number - 1) / 50) * 50 + 1;
    const title = s.number ? `Nr. ${start} bis ${start + 49}` : 'Thüringer Naturschätze';
    if (!pages.has(title)) pages.set(title, []);
    pages.get(title).push(s);
  }
  $('pages').replaceChildren(...[...pages].flatMap(([title, items]) => [
    el('h2', {}, title, el('span', { class: 'quiet' }, `${items.filter((s) => collected[s.id]).length}/${items.length}`)),
    el('div', { class: 'page' }, ...items.map((s) => el('a', {
      href: `#stempel/${s.id}`,
      title: s.name,
      'aria-label': `${s.number ? `Nr. ${s.number}, ` : ''}${s.name}, ${collected[s.id] ? 'gesammelt' : 'offen'}`,
    }, stampMark(s, true)))),
  ]));
}

$('export').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([createBackup(collected)], { type: 'application/json' }));
  el('a', { href: url, download: `stempel-${new Date().toISOString().slice(0, 10)}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
});
$('import').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', async (event) => {
  const [file] = event.target.files;
  event.target.value = '';
  if (!file) return;
  const message = $('backup-message');
  try {
    const merged = mergeCollected(collected, parseBackup(await file.text()));
    const added = Object.keys(merged).length - Object.keys(collected).length;
    save(merged);
    renderAll();
    message.textContent = added === 1 ? '1 Stempel hinzugefügt.' : `${added} Stempel hinzugefügt.`;
  } catch (error) {
    message.textContent = error.name === 'QuotaExceededError' ? 'Der Speicher des Browsers ist voll.' : error.message;
  }
});

// ---------- Detail sheet ----------

function openStamp(id) {
  // Moving from one stamp to the next replaces the entry, so "back" closes the sheet.
  if (openId) {
    history.replaceState(null, '', `#stempel/${id}`);
    route();
  } else location.hash = `stempel/${id}`;
}

function closeStamp() {
  if (openedInApp) history.back();
  else {
    history.replaceState(null, '', `#${document.body.dataset.view}`);
    route();
  }
}

function renderDetail({ fresh = false } = {}) {
  const s = byId.get(openId);
  $('detail').hidden = !s;
  if (!s) return;
  const entry = collected[s.id];
  const mark = stampMark(s);
  if (fresh) mark.classList.add('fresh');

  const closeIcon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  closeIcon.setAttribute('viewBox', '0 0 24 24');
  closeIcon.innerHTML = '<path d="M6 6l12 12M18 6L6 18"/>';
  const close = el('button', { type: 'button', class: 'close', 'aria-label': 'Schließen' }, closeIcon);
  close.addEventListener('click', closeStamp);

  const message = el('p', { class: 'message', role: 'status' });
  const button = entry ? null : el('button', { type: 'button', class: 'primary' }, 'Stempeln');
  button?.addEventListener('click', () => collect(s, button, message));
  if (entry) message.textContent = `Gestempelt am ${dateLong.format(new Date(entry.at))}`;

  const onMap = el('a', { href: '#karte' }, 'Auf der Karte');
  onMap.addEventListener('click', (event) => {
    event.preventDefault();
    document.body.dataset.view = 'karte';
    updateNav();
    focusOnMap(s);
  });

  $('detail').replaceChildren(
    el('div', { class: 'head' }, mark,
      el('div', {},
        el('h2', { id: 'detail-name' }, s.name),
        el('p', { class: 'quiet' }, s.number ? `Touringen Nr. ${s.number}` : 'Sonderstempel Thüringer Naturschätze'),
        el('p', { class: 'quiet far' }, distanceText(s))),
      close),
    ...(s.note ? [el('p', { class: 'note' }, s.note)] : []),
    message,
    el('div', { class: 'actions' }, button,
      onMap,
      el('a', { href: `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lon}`, target: '_blank', rel: 'noopener' }, 'Route in Google Maps')),
  );
}

async function collect(s, button, message) {
  button.disabled = true;
  button.textContent = 'Standort wird geprüft …';
  message.className = 'message';
  message.textContent = '';
  try {
    // Stop early once the answer is certain: you are there, or clearly not.
    const fix = await locate((f) => {
      const { result } = checkIn(s, f);
      return result === 'ok' || (result === 'far' && f.accuracy <= 50);
    });
    const { result, metres } = checkIn(s, fix);
    if (result === 'inaccurate') throw new Error(`Das GPS ist noch zu ungenau (±${Math.round(fix.accuracy)} m). Warte kurz an einer offenen Stelle und versuche es erneut.`);
    if (result === 'far') throw new Error(`Du bist noch ${formatDistance(metres)} entfernt. Zum Stempeln musst du auf 100 m heran.`);
    try {
      save(mergeCollected(load(), { [s.id]: { at: new Date().toISOString() } }));
    } catch {
      throw new Error('Der Stempel konnte nicht gespeichert werden. Prüfe, ob der Browser Websitedaten speichern darf.');
    }
    navigator.vibrate?.(60);
    renderAll({ fresh: openId === s.id });
  } catch (error) {
    button.disabled = false;
    button.textContent = 'Stempeln';
    message.className = 'message error';
    message.textContent = error.message;
  }
}

function focusOnMap(s) {
  map.setView([s.lat, s.lon], Math.max(map.getZoom(), 14), { animate: false });
  // Lift the point above the sheet, which covers the lower part on phones.
  if (!wide.matches) map.panBy([0, $('detail').offsetHeight / 2], { animate: false });
}

// ---------- Navigation ----------

function updateNav() {
  for (const link of document.querySelectorAll('nav a')) {
    const view = link.getAttribute('href').slice(1);
    const current = view === document.body.dataset.view || (wide.matches && view === 'liste' && document.body.dataset.view === 'karte');
    if (current) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}

function route(event) {
  const [name, id] = location.hash.slice(1).split('/');
  const before = openId;
  openId = name === 'stempel' && byId.has(id) ? id : null;
  if (VIEWS.includes(name)) document.body.dataset.view = name;
  if (openId && !before) openedInApp = Boolean(event);
  updateNav();
  renderDetail();
  updateMarkers();
  if (openId && openId !== before) {
    if (wide.matches || !event) focusOnMap(byId.get(openId));
    $('detail').focus({ preventScroll: true });
  }
}

function renderAll(options) {
  renderList();
  renderBooklet();
  renderDetail(options);
  updateMarkers();
}

addEventListener('hashchange', route);
wide.addEventListener('change', updateNav);
addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && openId) closeStamp();
});
addEventListener('storage', (event) => {
  if (event.key !== STORE) return;
  collected = load();
  renderAll();
});

// ---------- Start ----------

try {
  const response = await fetch('data/stamps.json');
  if (!response.ok) throw new Error(String(response.status));
  const data = await response.json();
  stamps = data.stamps;
  byId = new Map(stamps.map((s) => [s.id, s]));
  $('updated').textContent = new Date(data.updated).toLocaleDateString('de-DE');
  addMarkers();
  updateZoom();
  renderList();
  renderBooklet();
  route();
} catch (error) {
  console.error(error);
  $('rows').replaceChildren(el('li', { class: 'empty' }, 'Die Stempelstellen konnten nicht geladen werden. Prüfe deine Verbindung und lade die Seite neu.'));
  document.body.dataset.view = 'liste';
}

// Show the position straight away if that was allowed before; never ask unprompted.
navigator.permissions?.query({ name: 'geolocation' }).then((permission) => {
  if (permission.state === 'granted') {
    following = true;
    follow();
  }
}).catch(() => {});

// While developing, a service worker would serve stale files. Use ?sw to test offline mode locally.
const local = ['localhost', '127.0.0.1'].includes(location.hostname);
if ('serviceWorker' in navigator && (!local || new URLSearchParams(location.search).has('sw'))) {
  navigator.serviceWorker.register('sw.js').catch(console.error);
}

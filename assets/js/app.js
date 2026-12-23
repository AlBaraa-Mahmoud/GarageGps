import { t, setLang, lang, detectLang } from './i18n.js?v=12';
import { icon } from './icons.js?v=12';
import { isOpenAt, parseOpeningHours } from './hours.js?v=12';
import {
  CATEGORIES, buildOverpassQuery, fetchOverpass, saveArea, savedArea, toPlaces, placeName, placePhone, placeWebsite,
  displayName, placeStreet, nearStreet, cachedNearStreet, streetsFor,
  placeAddress, placeServices, placeFacts, searchPlaces, formatDistance, directionsUrl, osmUrl, distanceMeters,
} from './data.js?v=12';
import { fetchRoute, stepText, stepIcon, formatDuration } from './route.js?v=12';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isDesktop = () => window.matchMedia('(min-width: 900px)').matches;
const RADII = [2000, 5000, 10000, 20000];
const CAIRO = { lat: 30.0444, lon: 31.2357 };

const state = {
  origin: null,        // { lat, lon }
  originLabel: '',
  fromGeo: false,
  me: null,            // last known user position
  radius: 5000,
  category: 'all',
  places: [],
  status: 'idle',      // idle | locating | loading | ready | error
  selected: null,
  controller: null,
  pendingPlaceKey: null,
};

// ---------------------------------------------------------------- Map
const map = L.map('map', { zoomControl: false, attributionControl: true, tap: true }).setView([CAIRO.lat, CAIRO.lon], 12);
// OpenStreetMap's own tiles (no key). Dark mode recolours them with a CSS filter.
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);

const markerLayer = L.layerGroup().addTo(map);
let programmaticUntil = 0; // moves before this time come from the app, not the user
const markers = new Map();
let meMarker = null;
let originMarker = null;
let radiusCircle = null;

// Space the top bar and sheet take, so we can center things in the visible map.
function insets() {
  const topH = $('#topbar').getBoundingClientRect().height;
  if (isDesktop()) return { top: 16, bottom: 16, left: document.dir === 'rtl' ? 16 : 420, right: document.dir === 'rtl' ? 420 : 16 };
  const sheetRect = $('#sheet').getBoundingClientRect();
  const visible = Math.max(0, window.innerHeight - sheetRect.top);
  return { top: topH, bottom: visible, left: 0, right: 0 };
}

function focusOn(latlng, zoom) {
  const z = zoom ?? map.getZoom();
  const i = insets();
  const size = map.getSize();
  const target = map.project(latlng, z);
  const offsetX = (i.left - i.right) / 2;
  const offsetY = (i.top - i.bottom) / 2;
  const center = map.unproject(target.subtract([offsetX, offsetY]), z);
  programmaticUntil = performance.now() + 1200;
  map.flyTo(center, z, { duration: 0.6 });
  return size;
}

function fitTo(latlngs) {
  if (!latlngs.length) return;
  const i = insets();
  const bounds = L.latLngBounds(latlngs);
  programmaticUntil = performance.now() + 1200;
  map.flyToBounds(bounds, {
    paddingTopLeft: [i.left + 30, i.top + 20],
    paddingBottomRight: [i.right + 30, i.bottom + 20],
    maxZoom: 16,
    duration: 0.7,
  });
}

// ---------------------------------------------------------------- Static text
function renderStatic() {
  $('#searchInput').placeholder = t('searchPlaceholder');
  $('#langBtn').textContent = t('language');
  $('#introLang').textContent = t('language');
  $('#introTitle').textContent = t('introTitle');
  $('#introBody').textContent = t('introBody');
  $('#introLocate').innerHTML = `${icon('locate', 20)}<span>${esc(t('useLocation'))}</span>`;
  $('#introSearch').innerHTML = `${icon('search', 20)}<span>${esc(t('searchInstead'))}</span>`;
  $('#recenterBtn').setAttribute('aria-label', t('recenter'));
  $('#recenterBtn').title = t('recenter');
  $('#radiusLabel').textContent = t('radius');
  $('#searchAreaBtn').innerHTML = `${icon('refresh', 16)}<span>${esc(t('searchArea'))}</span>`;
  $('#dataNote').textContent = t('dataNote');
  $('#searchClear').setAttribute('aria-label', t('clear'));
  [...$('#radiusSelect').options].forEach((o) => { o.textContent = `${Number(o.value) / 1000} ${t('km')}`; });
  document.querySelectorAll('[data-icon]').forEach((el) => {
    if (!el.dataset.iconDone) { el.innerHTML = icon(el.dataset.icon, 20); el.dataset.iconDone = '1'; }
  });
  document.title = `GarageGPS · ${t('tagline')}`;
  document.querySelector('meta[name=description]')?.setAttribute('content', t('metaDesc'));
}

// ---------------------------------------------------------------- Chips
function renderChips() {
  const counts = { all: state.places.length };
  for (const p of state.places) counts[p.category.id] = (counts[p.category.id] || 0) + 1;
  const showCounts = state.status === 'ready';
  const items = [{ id: 'all', en: t('all'), ar: t('all'), color: 'var(--accent)', icon: 'all' }, ...CATEGORIES];
  $('#chips').innerHTML = items.map((c) => {
    const label = lang() === 'ar' ? c.ar : c.en;
    const n = counts[c.id] || 0;
    return `<button class="chip" role="tab" type="button" data-cat="${c.id}" aria-selected="${state.category === c.id}" style="--c:${c.color}">
      <span class="dot">${icon(c.icon, 14, 2.4)}</span><span>${esc(label)}</span>${showCounts ? `<span class="count">${n}</span>` : ''}
    </button>`;
  }).join('');
}

$('#chips').addEventListener('click', (e) => {
  const btn = e.target.closest('.chip');
  if (!btn) return;
  state.category = btn.dataset.cat;
  btn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  closeDetail(false);
  renderChips();
  renderResults(true);
});

// ---------------------------------------------------------------- Sheet
const SHEET_STATES = ['collapsed', 'peek', 'full'];
function sheetVisiblePx(name) {
  const h = window.innerHeight;
  if (name === 'collapsed') return 128;
  if (name === 'peek') return Math.round(h * 0.46);
  return $('#sheet').getBoundingClientRect().height;
}
function setSheet(name) {
  const sheet = $('#sheet');
  sheet.dataset.state = name;
  const px = isDesktop() ? 0 : sheetVisiblePx(name);
  document.documentElement.style.setProperty('--sheet-visible', `${px}px`);
}

(function sheetDrag() {
  const sheet = $('#sheet');
  let startY = 0; let startVisible = 0; let dragging = false; let moved = false; let lastY = 0; let lastT = 0; let v = 0;
  function onDown(e, el) {
    if (isDesktop()) return;
    if (e.target.closest('select, button, a')) return;
    dragging = true; moved = false;
    startY = e.clientY; lastY = e.clientY; lastT = performance.now(); v = 0;
    startVisible = window.innerHeight - sheet.getBoundingClientRect().top;
    sheet.classList.add('is-dragging');
    el?.setPointerCapture?.(e.pointerId);
  }
  function onMove(e) {
    if (!dragging) return;
    const dy = e.clientY - startY;
    if (Math.abs(dy) > 4) moved = true;
    const now = performance.now();
    v = (e.clientY - lastY) / Math.max(1, now - lastT);
    lastY = e.clientY; lastT = now;
    const maxV = sheet.getBoundingClientRect().height;
    const visible = Math.min(maxV, Math.max(96, startVisible - dy));
    document.documentElement.style.setProperty('--sheet-visible', `${visible}px`);
  }
  function onUp() {
    if (!dragging) return;
    dragging = false;
    sheet.classList.remove('is-dragging');
    if (!moved) {
      // A tap on the handle area toggles between peek and full.
      const cur = sheet.dataset.state;
      setSheet(cur === 'full' ? 'peek' : cur === 'collapsed' ? 'peek' : 'full');
      return;
    }
    const visible = window.innerHeight - sheet.getBoundingClientRect().top;
    let target;
    if (v < -0.5) target = sheet.dataset.state === 'collapsed' ? 'peek' : 'full';
    else if (v > 0.5) target = sheet.dataset.state === 'full' ? 'peek' : 'collapsed';
    else {
      target = SHEET_STATES.reduce((best, s) => (Math.abs(sheetVisiblePx(s) - visible) < Math.abs(sheetVisiblePx(best) - visible) ? s : best), 'peek');
    }
    setSheet(target);
  }
  const grab = $('#sheetGrab');
  grab.addEventListener('pointerdown', (e) => onDown(e, grab));
  grab.addEventListener('pointermove', onMove);
  grab.addEventListener('pointerup', onUp);
  grab.addEventListener('pointercancel', onUp);
  // The detail header can be dragged too.
  const detail = $('#detail');
  detail.addEventListener('pointerdown', (e) => { const top = e.target.closest('.detail-top'); if (top) onDown(e, top); });
  detail.addEventListener('pointermove', onMove);
  detail.addEventListener('pointerup', onUp);
  detail.addEventListener('pointercancel', onUp);
})();

// ---------------------------------------------------------------- Results
function filtered() {
  return state.category === 'all' ? state.places : state.places.filter((p) => p.category.id === state.category);
}

function headerText() {
  const label = state.fromGeo ? t('nearYou') : `${t('near')} ${state.originLabel}`;
  if (state.status === 'loading' || state.status === 'locating') {
    $('#sheetTitle').textContent = state.status === 'locating' ? t('locating') : label;
    $('#sheetSub').textContent = state.status === 'locating' ? '' : t('loading');
    return;
  }
  if (!state.origin) {
    $('#sheetTitle').textContent = t('appName');
    $('#sheetSub').textContent = t('tagline');
    return;
  }
  const n = filtered().length;
  $('#sheetTitle').textContent = state.status === 'ready' ? t('places', n) : label;
  $('#sheetSub').textContent = `${label} · ${t('within')} ${state.radius / 1000} ${t('km')}`;
}

function openBadge(tags) {
  const oh = tags.opening_hours;
  if (!oh) return '';
  if (oh.trim() === '24/7') return `<span class="badge open">${esc(t('open247'))}</span>`;
  const open = isOpenAt(oh);
  if (open === true) return `<span class="badge open">${esc(t('openNow'))}</span>`;
  if (open === false) return `<span class="badge closed">${esc(t('closedNow'))}</span>`;
  return '';
}

function catLabel(c) { return lang() === 'ar' ? c.ar : c.en; }

function renderList(list) {
  $('#list').innerHTML = list.map((p, i) => {
    const name = placeName(p, lang());
    const svc = placeServices(p, lang()).services.slice(0, 2).join(' · ');
    const shown = displayName(p, lang(), cachedNearStreet(p, lang()));
    return `<li><button class="card ${state.selected?.key === p.key ? 'is-active' : ''}" type="button" data-key="${p.key}" style="--c:${p.category.color};--i:${Math.min(i, 14)}">
      <span class="card-ico">${icon(p.category.icon, 22)}</span>
      <span class="card-main">
        <span class="card-name ${name ? '' : 'unnamed'}" dir="auto">${esc(shown)}</span>
        <span class="card-meta">${name ? `<span>${esc(catLabel(p.category))}</span>` : `<span class="badge noname">${esc(t('unnamed'))}</span>`}${openBadge(p.tags)}${svc ? `<span class="sep"></span><span>${esc(svc)}</span>` : ''}</span>
      </span>
      <span class="card-dist">${esc(formatDistance(p.distance, t))}</span>
    </button></li>`;
  }).join('');
}

function renderMarkers(list) {
  markerLayer.clearLayers();
  markers.clear();
  list.forEach((p, i) => {
    const html = `<div class="mk ${placeName(p, lang()) ? '' : 'is-unnamed'} ${state.selected?.key === p.key ? 'is-active' : ''}" style="--c:${p.category.color};--i:${Math.min(i, 40)}">${icon(p.category.icon, 16, 2.4)}</div>`;
    const m = L.marker([p.lat, p.lon], {
      icon: L.divIcon({ className: 'mk-wrap', html, iconSize: [34, 34], iconAnchor: [17, 34] }),
      title: displayName(p, lang(), cachedNearStreet(p, lang())),
      keyboard: true,
      riseOnHover: true,
    });
    m.on('click', () => openDetail(p));
    m.addTo(markerLayer);
    markers.set(p.key, m);
  });
}

function setStateBox(html) {
  const box = $('#stateBox');
  if (!html) { box.hidden = true; box.innerHTML = ''; return; }
  box.hidden = false;
  box.innerHTML = html;
}

function savedWhen(ts) {
  const d = new Date(ts);
  const locale = lang() === 'ar' ? 'ar-EG' : 'en-GB';
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
}

function renderResults(fit = false) {
  headerText();
  const list = filtered();
  if (state.status === 'loading' || state.status === 'locating') {
    setStateBox(`<div class="loading-line"><span class="radar"></span>${esc(state.status === 'locating' ? t('locating') : t('loading'))}</div>`);
    $('#list').innerHTML = Array.from({ length: 6 }, () => '<li class="skeleton"><span class="sk ic"></span><span style="flex:1"><span class="sk l1" style="display:block"></span><span class="sk l2" style="display:block"></span></span></li>').join('');
    markerLayer.clearLayers();
    return;
  }
  if (state.status === 'error') {
    setStateBox(`<div class="s-ico">${icon('refresh', 30)}</div><h3>${esc(t('errorTitle'))}</h3><p>${esc(t('errorBody'))}</p>
      <button class="btn primary" type="button" data-act="retry">${icon('refresh', 18)}<span>${esc(t('retry'))}</span></button>`);
    $('#list').innerHTML = '';
    markerLayer.clearLayers();
    return;
  }
  if (state.status !== 'ready') { setStateBox(''); $('#list').innerHTML = ''; return; }
  if (!list.length) {
    const canWiden = state.radius < RADII[RADII.length - 1];
    setStateBox(`<div class="s-ico">${icon('search', 30)}</div><h3>${esc(t('emptyTitle'))}</h3><p>${esc(t('emptyBody'))}</p>
      ${canWiden ? `<button class="btn primary" type="button" data-act="widen">${esc(t('widen'))}</button>` : ''}`);
  } else {
    setStateBox(state.savedAt ? `<p class="saved-note">${icon('refresh', 15)}<span>${esc(t('savedNote', savedWhen(state.savedAt)))}</span> <button type="button" data-act="retry">${esc(t('retry'))}</button></p>` : '');
  }
  renderList(list);
  renderMarkers(list);
  fillStreets(list);
  if (fit) {
    const pts = list.slice(0, 12).map((p) => [p.lat, p.lon]);
    pts.push([state.origin.lat, state.origin.lon]);
    if (list.length) fitTo(pts); else focusOn([state.origin.lat, state.origin.lon], 14);
  }
}

$('#sheetBody').addEventListener('click', (e) => {
  const card = e.target.closest('.card');
  if (card) {
    const p = state.places.find((x) => x.key === card.dataset.key);
    if (p) openDetail(p);
    return;
  }
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'retry') load();
  if (act === 'widen') {
    const next = RADII.find((r) => r > state.radius) || state.radius;
    state.radius = next;
    $('#radiusSelect').value = String(next);
    load();
  }
});

$('#radiusSelect').addEventListener('change', (e) => {
  state.radius = Number(e.target.value);
  if (state.origin) load();
});

// ---------------------------------------------------------------- Streets for unnamed places
// Places with no name on the map get "type · near <street>". The nearest named
// street comes from OpenStreetMap in one request for the whole list, and is
// cached on the device. If that fails, opening a place asks OSM's reverse
// geocoder for that one place. Either way the label stays the plain type when
// no street is found.
let streetGen = 0;
function applyStreet(p) {
  const label = displayName(p, lang(), cachedNearStreet(p, lang()));
  const card = document.querySelector(`.card[data-key="${CSS.escape(p.key)}"] .card-name`);
  if (card) card.textContent = label;
  markers.get(p.key)?.getElement()?.setAttribute('title', label);
  if (state.selected?.key === p.key) {
    const h = document.querySelector('#detail .d-name');
    if (h) h.textContent = label;
  }
}
async function fillStreets(list) {
  const gen = ++streetGen;
  const l = lang();
  const todo = list
    .filter((p) => !placeName(p, l) && !placeStreet(p.tags, l) && cachedNearStreet(p, l) === undefined)
    .slice(0, 40);
  if (!todo.length) return;
  try {
    await streetsFor(todo, l);
  } catch { return; }
  if (gen !== streetGen || l !== lang()) return;
  todo.forEach(applyStreet);
}
async function queueStreet(p) {
  const l = lang();
  try {
    await nearStreet(p, l);
    if (l === lang()) applyStreet(p);
  } catch { /* keep the plain type label */ }
}

// ---------------------------------------------------------------- Loading data
function drawOrigin() {
  if (originMarker) { originMarker.remove(); originMarker = null; }
  if (radiusCircle) { radiusCircle.remove(); radiusCircle = null; }
  if (!state.origin) return;
  radiusCircle = L.circle([state.origin.lat, state.origin.lon], {
    radius: state.radius, color: '#ff5e1a', weight: 1.5, opacity: 0.5, fillOpacity: 0.04, interactive: false,
  }).addTo(map);
  if (!state.fromGeo) {
    originMarker = L.marker([state.origin.lat, state.origin.lon], {
      icon: L.divIcon({ className: 'mk-wrap', html: '<div class="origin-pin"></div>', iconSize: [22, 22], iconAnchor: [11, 11] }),
      interactive: false, zIndexOffset: -100,
    }).addTo(map);
  }
}

function drawMe() {
  if (!state.me) return;
  const ll = [state.me.lat, state.me.lon];
  if (meMarker) meMarker.setLatLng(ll);
  else {
    meMarker = L.marker(ll, {
      icon: L.divIcon({ className: 'mk-wrap', html: '<div class="me"></div>', iconSize: [20, 20], iconAnchor: [10, 10] }),
      interactive: false, zIndexOffset: 1000,
    }).addTo(map);
  }
}

async function load() {
  if (!state.origin) return;
  state.controller?.abort();
  const controller = new AbortController();
  state.controller = controller;
  state.status = 'loading';
  state.places = [];
  closeDetail(false);
  $('#searchAreaBtn').hidden = true;
  renderChips();
  renderResults();
  drawOrigin();
  saveHash();
  focusOn([state.origin.lat, state.origin.lon], state.radius <= 2000 ? 15 : state.radius <= 5000 ? 14 : state.radius <= 10000 ? 13 : 12);
  try {
    const elements = await fetchOverpass(buildOverpassQuery(state.origin.lat, state.origin.lon, state.radius), { signal: controller.signal });
    if (controller.signal.aborted) return;
    saveArea(state.origin.lat, state.origin.lon, state.radius, elements);
    state.savedAt = null;
    showPlaces(elements);
  } catch (err) {
    if (err.name === 'AbortError') return;
    console.warn('Overpass failed', err);
    const saved = savedArea(state.origin.lat, state.origin.lon, state.radius);
    if (saved && saved.elements.length) { state.savedAt = saved.savedAt; showPlaces(saved.elements); return; }
    state.status = 'error';
    renderChips();
    renderResults();
  }
}

function showPlaces(elements) {
  state.places = toPlaces(elements, state.origin).filter((p) => p.distance <= state.radius * 1.05);
  state.status = 'ready';
  renderChips();
  renderResults(true);
  if (state.pendingPlaceKey) {
    const p = state.places.find((x) => x.key === state.pendingPlaceKey);
    state.pendingPlaceKey = null;
    if (p) openDetail(p);
  }
}

function setOrigin(lat, lon, label, fromGeo) {
  state.origin = { lat, lon };
  state.originLabel = label || '';
  state.fromGeo = !!fromGeo;
  localStorage.setItem('garagegps.last', JSON.stringify({ lat, lon, label: state.originLabel, fromGeo: state.fromGeo }));
}

// ---------------------------------------------------------------- Geolocation
function geoMessage(err) {
  if (!('geolocation' in navigator)) return t('geoUnsupported');
  if (err && err.code === 1) return t('geoDenied');
  return t('geoUnavailable');
}

function locate({ fromIntro = false } = {}) {
  const fab = $('#recenterBtn');
  if (!('geolocation' in navigator)) { onGeoFail(null, fromIntro); return; }
  fab.classList.add('is-busy');
  if (!state.origin) { state.status = 'locating'; renderResults(); }
  const btn = $('#introLocate');
  btn.disabled = true;
  btn.innerHTML = `<span class="radar" style="border-color:#fff;border-top-color:transparent"></span><span>${esc(t('locating'))}</span>`;
  const resetBtn = () => { btn.innerHTML = `${icon('locate', 20)}<span>${esc(t('useLocation'))}</span>`; };
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      fab.classList.remove('is-busy');
      btn.disabled = false;
      resetBtn();
      state.me = { lat: pos.coords.latitude, lon: pos.coords.longitude };
      drawMe();
      hideIntro();
      setOrigin(state.me.lat, state.me.lon, t('nearYou'), true);
      load();
    },
    (err) => {
      fab.classList.remove('is-busy');
      btn.disabled = false;
      resetBtn();
      if (state.status === 'locating') { state.status = 'idle'; renderResults(); }
      onGeoFail(err, fromIntro);
    },
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 },
  );
}

function onGeoFail(err, fromIntro) {
  const msg = geoMessage(err);
  if (fromIntro || !$('#intro').hidden) {
    const box = $('#introMsg');
    box.textContent = msg;
    box.hidden = false;
  } else {
    toast(msg);
  }
}

$('#recenterBtn').addEventListener('click', () => {
  if (state.me && state.fromGeo) {
    focusOn([state.me.lat, state.me.lon], Math.max(map.getZoom(), 14));
  } else {
    locate();
  }
});

// ---------------------------------------------------------------- Search
let searchCtl = null;
async function runSearch(q) {
  const box = $('#searchResults');
  q = q.trim();
  if (!q) return;
  searchCtl?.abort();
  searchCtl = new AbortController();
  box.hidden = false;
  box.innerHTML = `<div class="r-msg"><span class="loading-line" style="justify-content:flex-start;padding:0"><span class="radar"></span>${esc(t('search'))}…</span></div>`;
  try {
    const results = await searchPlaces(q, lang(), { signal: searchCtl.signal });
    if (!results.length) { box.innerHTML = `<div class="r-msg">${esc(t('noResults'))}</div>`; return; }
    box.innerHTML = results.map((r, i) => `<button type="button" role="option" data-i="${i}"><span class="r-ico">${icon('pin', 18)}</span><span><strong>${esc(r.short)}</strong><small>${esc(r.name)}</small></span></button>`).join('');
    box.onclick = (e) => {
      const b = e.target.closest('button[data-i]');
      if (!b) return;
      choose(results[Number(b.dataset.i)]);
    };
  } catch (err) {
    if (err.name === 'AbortError') return;
    box.innerHTML = `<div class="r-msg">${esc(t('searchError'))}</div>`;
  }
}

// Let typed text keep its own direction, so a Latin place name isn't cut off in Arabic and the other way round.
function fitSearchDir() {
  const el = $('#searchInput');
  const m = el.value.match(/[A-Za-z\u0590-\u08FF]/);
  if (!m) el.removeAttribute('dir');
  else el.dir = /[A-Za-z]/.test(m[0]) ? 'ltr' : 'rtl';
}

function choose(r) {
  $('#searchResults').hidden = true;
  $('#searchInput').value = r.short;
  fitSearchDir();
  $('#searchClear').hidden = false;
  $('#searchInput').blur();
  hideIntro();
  setOrigin(r.lat, r.lon, r.short, false);
  load();
}

$('#searchForm').addEventListener('submit', (e) => { e.preventDefault(); runSearch($('#searchInput').value); });
$('#searchInput').addEventListener('input', (e) => {
  fitSearchDir();
  $('#searchClear').hidden = !e.target.value;
  if (!e.target.value) $('#searchResults').hidden = true;
});
$('#searchClear').addEventListener('click', () => {
  $('#searchInput').value = '';
  fitSearchDir();
  $('#searchClear').hidden = true;
  $('#searchResults').hidden = true;
  $('#searchInput').focus();
});
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('#searchResults, #searchForm')) $('#searchResults').hidden = true;
});

// "Search this area" after the map moves away from the current origin.
map.on('moveend', () => {
  if (performance.now() < programmaticUntil) return;
  if (!state.origin || state.status === 'loading') return;
  const c = map.getCenter();
  const d = distanceMeters(c.lat, c.lng, state.origin.lat, state.origin.lon);
  $('#searchAreaBtn').hidden = d < Math.max(800, state.radius * 0.35);
});
map.on('dragstart', () => { programmaticUntil = 0; });
$('#searchAreaBtn').addEventListener('click', () => {
  const c = map.getCenter();
  setOrigin(c.lat, c.lng, lang() === 'ar' ? 'المنطقة دي' : 'this area', false);
  load();
});

// ---------------------------------------------------------------- Detail
function hoursSection(oh) {
  if (!oh) return `<p class="muted">${esc(t('hoursUnknown'))}</p>`;
  if (oh.trim() === '24/7') return `<p><span class="badge open">${esc(t('open247'))}</span></p>`;
  const parsed = parseOpeningHours(oh);
  if (!parsed || !parsed.week) return `<p class="muted" dir="ltr" style="text-align:start">${esc(oh)}</p>`;
  const today = (new Date().getDay() + 6) % 7;
  const fmt = (m) => `${String(Math.floor((m % 1440) / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const rows = parsed.week.map((ranges, d) => {
    const txt = ranges.length ? ranges.map(([s, e]) => `${fmt(s)}–${fmt(e)}`).join(', ') : t('closedDay');
    return `<tr class="${d === today ? 'today' : ''}"><td>${esc(t('days')[d])}</td><td dir="ltr">${esc(txt)}</td></tr>`;
  }).join('');
  return `<table class="hours"><tbody>${rows}</tbody></table>`;
}

function openDetail(p) {
  if (routeState && routeState.place.key !== p.key) closeRoute();
  state.selected = p;
  const name = placeName(p, lang());
  const phone = placePhone(p.tags);
  const web = placeWebsite(p.tags);
  const addr = placeAddress(p.tags, lang());
  const { services, fuels, sockets } = placeServices(p, lang());
  const facts = placeFacts(p, lang(), t);
  const d = $('#detail');
  d.style.setProperty('--c', p.category.color);
  d.innerHTML = `
    <div class="detail-top">
      <div class="handle" aria-hidden="true"></div>
      <button class="icon-btn back" type="button" data-act="back" aria-label="${esc(t('back'))}">${icon('back', 20)}</button>
      <span style="flex:1"></span>
      <button class="icon-btn" type="button" data-act="close" aria-label="${esc(t('close'))}">${icon('close', 18)}</button>
    </div>
    <div class="detail-scroll">
      <span class="d-cat" style="--c:${p.category.color}">${icon(p.category.icon, 16, 2.4)}${esc(catLabel(p.category))}</span>
      <h2 class="d-name" dir="auto">${esc(displayName(p, lang(), cachedNearStreet(p, lang())))}</h2>
      ${name ? '' : `<p class="noname-note">${esc(t('unnamedNote'))}</p>`}
      <div class="d-meta"><strong>${esc(formatDistance(p.distance, t))}</strong>${openBadge(p.tags) ? `<span class="sep"></span>${openBadge(p.tags)}` : ''}${addr ? `<span class="sep"></span><span>${esc(addr)}</span>` : ''}</div>
      <div class="d-actions">
        <button class="act primary" type="button" data-act="route">${icon('nav', 20)}<span>${esc(t('directions'))}</span></button>
        ${phone ? `<a class="act" href="tel:${esc(phone.replace(/[^\d+]/g, ''))}">${icon('phone', 20)}<span>${esc(t('call'))}</span></a>` : ''}
        ${web ? `<a class="act" href="${esc(web)}" target="_blank" rel="noopener nofollow">${icon('globe', 20)}<span>${esc(t('website'))}</span></a>` : ''}
        <button class="act" type="button" data-act="share">${icon('share', 20)}<span>${esc(t('share'))}</span></button>
      </div>
      <section class="d-sec">
        <h3>${esc(t('services'))}</h3>
        ${services.length ? `<div class="tags">${services.map((s) => `<span class="tag">${icon('check', 14, 3)}${esc(s)}</span>`).join('')}</div>` : `<p class="muted">${esc(t('noServices'))}</p>`}
      </section>
      ${fuels.length ? `<section class="d-sec"><h3>${esc(t('fuelTypes'))}</h3><div class="tags">${fuels.map((s) => `<span class="tag">${esc(s)}</span>`).join('')}</div></section>` : ''}
      ${sockets.length ? `<section class="d-sec"><h3>${esc(t('sockets'))}</h3><div class="tags">${sockets.map((s) => `<span class="tag">${esc(s)}</span>`).join('')}</div></section>` : ''}
      <section class="d-sec"><h3>${esc(t('hours'))}</h3>${hoursSection(p.tags.opening_hours)}</section>
      <section class="d-sec"><h3>${esc(t('address'))}</h3><p class="${addr ? '' : 'muted'}" style="margin:0;line-height:1.5">${esc(addr || t('addressUnknown'))}</p>${phone ? `<p class="muted" dir="ltr" style="text-align:start;margin-top:6px">${esc(phone)}</p>` : ''}</section>
      ${facts.length ? `<section class="d-sec"><h3>${esc(t('details'))}</h3><dl class="facts">${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></section>` : ''}
      <a class="osm-link" href="${osmUrl(p)}" target="_blank" rel="noopener">${icon('external', 14)}${esc(t('openInOsm'))}</a>
      <p class="data-note" style="margin-inline:0">${esc(t('dataNote'))}</p>
    </div>`;
  d.hidden = false;
  d.scrollTop = 0;
  document.querySelectorAll('.mk.is-active').forEach((el) => el.classList.remove('is-active'));
  const m = markers.get(p.key);
  if (m) {
    m.getElement()?.querySelector('.mk')?.classList.add('is-active');
    m.setZIndexOffset(1000);
  }
  document.querySelectorAll('.card.is-active').forEach((el) => el.classList.remove('is-active'));
  document.querySelector(`.card[data-key="${CSS.escape(p.key)}"]`)?.classList.add('is-active');
  if (!isDesktop() && $('#sheet').dataset.state === 'collapsed') setSheet('peek');
  requestAnimationFrame(() => focusOn([p.lat, p.lon], Math.max(map.getZoom(), 16)));
  saveHash();
  if (!name && !placeStreet(p.tags, lang()) && cachedNearStreet(p, lang()) === undefined) {
    queueStreet(p);
  }
}

function closeDetail(refocus = true) {
  closeRoute();
  const d = $('#detail');
  if (d.hidden) return;
  d.hidden = true;
  const prev = state.selected;
  state.selected = null;
  document.querySelectorAll('.mk.is-active').forEach((el) => el.classList.remove('is-active'));
  if (prev) markers.get(prev.key)?.setZIndexOffset(0);
  saveHash();
  if (refocus && prev) document.querySelector(`.card[data-key="${CSS.escape(prev.key)}"]`)?.focus({ preventScroll: false });
}

$('#detail').addEventListener('click', async (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'back' || act === 'close') closeDetail();
  if (act === 'route' && state.selected) openRoute(state.selected);
  if (act === 'share' && state.selected) {
    const p = state.selected;
    const url = location.href;
    const title = displayName(p, lang(), cachedNearStreet(p, lang()));
    try {
      if (navigator.share) await navigator.share({ title, text: `${title} · GarageGPS`, url });
      else { await navigator.clipboard.writeText(url); toast(t('copied')); }
    } catch { /* user cancelled */ }
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!$('#searchResults').hidden) $('#searchResults').hidden = true;
    else if (routeState) closeRoute();
    else closeDetail();
  }
});


// ---------------------------------------------------------------- In-app directions
// Driving route from the user's location (or, if that's off, from the searched
// area) to the chosen place, drawn on this map with turn-by-turn steps.
const routeLayer = L.layerGroup().addTo(map);
let routeCtl = null;
let routeWatch = null;
let routeState = null;

function getPosition(timeout = 9000) {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) { reject(new Error('unsupported')); return; }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
      reject,
      { enableHighAccuracy: true, timeout, maximumAge: 60000 },
    );
  });
}

function routeShell(inner) {
  const p = routeState.place;
  return `
    <div class="detail-top">
      <div class="handle" aria-hidden="true"></div>
      <button class="icon-btn back" type="button" data-act="route-back" aria-label="${esc(t('back'))}">${icon('back', 20)}</button>
      <div class="route-title" dir="auto"><small>${esc(t('directions'))}</small><strong>${esc(displayName(p, lang(), cachedNearStreet(p, lang())))}</strong></div>
      <button class="icon-btn" type="button" data-act="route-back" aria-label="${esc(t('close'))}">${icon('close', 18)}</button>
    </div>
    <div class="detail-scroll">${inner}</div>`;
}

function renderRoute() {
  const v = $('#routeView');
  const rs = routeState;
  if (!rs) return;
  const gmaps = `<a class="osm-link" href="${directionsUrl(rs.place)}" target="_blank" rel="noopener">${icon('external', 14)}${esc(t('openGoogle'))}</a>`;
  if (rs.status === 'loading') {
    v.innerHTML = routeShell(`<div class="state"><div class="loading-line"><span class="radar"></span>${esc(t('routeLoading'))}</div></div>`);
    return;
  }
  if (rs.status === 'error') {
    v.innerHTML = routeShell(`<div class="state"><div class="s-ico">${icon('route', 30)}</div><h3>${esc(rs.noRoute ? t('noRoute') : t('routeError'))}</h3>
      ${rs.noRoute ? '' : `<button class="btn primary" type="button" data-act="route-retry">${icon('refresh', 18)}<span>${esc(t('retry'))}</span></button>`}
      <div>${gmaps}</div></div>`);
    return;
  }
  const r = rs.route;
  const eta = new Date(Date.now() + r.duration * 1000).toLocaleTimeString(lang() === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { hour: 'numeric', minute: '2-digit' });
  const dest = displayName(rs.place, lang(), cachedNearStreet(rs.place, lang()));
  const steps = r.steps.map((st, i) => {
    const ic = stepIcon(st);
    const rot = { straight: 0, 'slight right': 45, right: 90, 'sharp right': 135, 'slight left': -45, left: -90, 'sharp left': -135 }[ic];
    const glyph = rot !== undefined ? `<span style="transform:rotate(${rot}deg)">${icon('arrow', 20, 2.4)}</span>`
      : icon({ start: 'nav', flag: 'flag', roundabout: 'roundabout', uturn: 'uturn' }[ic] || 'arrow', 20, 2.2);
    return `<li><button class="step" type="button" data-step="${i}">
      <span class="step-ico ${ic === 'flag' ? 'is-end' : ''}">${glyph}</span>
      <span class="step-main"><span class="step-text">${esc(stepText(st, lang(), dest))}</span>
      ${st.type !== 'arrive' && st.distance > 0 ? `<span class="step-dist">${esc(formatDistance(st.distance, t))}</span>` : ''}</span>
    </button></li>`;
  }).join('');
  v.innerHTML = routeShell(`
    <div class="route-sum">
      <div class="route-big"><strong>${esc(formatDuration(r.duration, lang()))}</strong><span>${esc(formatDistance(r.distance, t))}</span></div>
      <p class="route-eta">${esc(t('arriveAround', eta))}</p>
      <p class="route-from">${icon(rs.fromGeo ? 'locate' : 'pin', 14)}<span>${esc(rs.fromGeo ? t('fromYou') : t('fromPlace', state.originLabel))}</span></p>
      ${rs.fromGeo ? '' : `<p class="noname-note">${esc(t('fromNote'))}</p>`}
    </div>
    <section class="d-sec"><h3>${esc(t('steps'))}</h3><ol class="steps">${steps}</ol></section>
    <p class="data-note" style="margin-inline:0">${esc(t('routeEstimate'))}</p>
    ${gmaps}`);
}

function drawRoute() {
  routeLayer.clearLayers();
  const rs = routeState;
  if (!rs?.route) return;
  L.polyline(rs.route.line, { color: '#ffffff', weight: 10, opacity: 0.95, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(routeLayer);
  L.polyline(rs.route.line, { color: '#2b8cff', weight: 6, opacity: 1, lineCap: 'round', lineJoin: 'round', interactive: false, className: 'route-line' }).addTo(routeLayer);
  if (!rs.fromGeo) {
    L.marker(rs.route.line[0], {
      icon: L.divIcon({ className: 'mk-wrap', html: '<div class="origin-pin"></div>', iconSize: [22, 22], iconAnchor: [11, 11] }),
      interactive: false,
    }).addTo(routeLayer);
  }
  fitTo(rs.route.line);
}

async function openRoute(p) {
  routeCtl?.abort();
  const ctl = new AbortController();
  routeCtl = ctl;
  routeState = { place: p, status: 'loading', fromGeo: false, route: null };
  const v = $('#routeView');
  v.hidden = false;
  if (!isDesktop() && $('#sheet').dataset.state === 'collapsed') setSheet('peek');
  renderRoute();
  let from = null;
  try {
    from = await getPosition();
    state.me = from;
    drawMe();
    routeState.fromGeo = true;
  } catch {
    from = state.origin;
    routeState.fromGeo = false;
  }
  if (ctl.signal.aborted || !from) return;
  try {
    const route = await fetchRoute(from, p, { signal: ctl.signal });
    if (ctl.signal.aborted) return;
    routeState.route = route;
    routeState.status = 'ready';
    renderRoute();
    drawRoute();
    // Keep the blue dot moving while the route is open.
    if (routeState.fromGeo && routeWatch === null && typeof navigator.geolocation?.watchPosition === 'function') {
      try {
        routeWatch = navigator.geolocation.watchPosition((pos) => {
          state.me = { lat: pos.coords.latitude, lon: pos.coords.longitude };
          drawMe();
        }, () => {}, { enableHighAccuracy: true, maximumAge: 5000 });
      } catch { routeWatch = null; }
    }
  } catch (err) {
    if (err.name === 'AbortError') return;
    console.warn('Routing failed', err);
    routeState.status = 'error';
    routeState.noRoute = !!err.noRoute;
    renderRoute();
  }
}

function closeRoute() {
  routeCtl?.abort();
  routeCtl = null;
  if (routeWatch !== null) { navigator.geolocation.clearWatch(routeWatch); routeWatch = null; }
  routeLayer.clearLayers();
  routeState = null;
  const v = $('#routeView');
  if (v) { v.hidden = true; v.innerHTML = ''; }
}

$('#routeView').addEventListener('click', (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'route-back') {
    const p = state.selected;
    closeRoute();
    if (p) focusOn([p.lat, p.lon], Math.max(map.getZoom(), 16));
    return;
  }
  if (act === 'route-retry' && routeState) { openRoute(routeState.place); return; }
  const step = e.target.closest('[data-step]');
  if (step && routeState?.route) {
    const st = routeState.route.steps[Number(step.dataset.step)];
    focusOn(st.location, 17);
  }
});

// ---------------------------------------------------------------- URL state (share links)
function saveHash() {
  if (!state.origin) return;
  const params = new URLSearchParams({ lat: state.origin.lat.toFixed(5), lon: state.origin.lon.toFixed(5), r: String(state.radius) });
  if (state.originLabel && !state.fromGeo) params.set('q', state.originLabel);
  if (state.selected) params.set('p', state.selected.key);
  history.replaceState(null, '', `#${params.toString()}`);
}

function readHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  const lat = Number(h.get('lat'));
  const lon = Number(h.get('lon'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !h.get('lat')) return null;
  const r = Number(h.get('r'));
  return { lat, lon, r: RADII.includes(r) ? r : 5000, q: h.get('q') || '', p: h.get('p') };
}

// ---------------------------------------------------------------- Intro + misc
function hideIntro() {
  const intro = $('#intro');
  if (intro.hidden) return;
  intro.classList.add('is-leaving');
  setTimeout(() => { intro.hidden = true; intro.classList.remove('is-leaving'); }, 300);
}

$('#introLocate').addEventListener('click', () => locate({ fromIntro: true }));
$('#introSearch').addEventListener('click', () => { hideIntro(); setTimeout(() => $('#searchInput').focus(), 50); });

function switchLang() {
  setLang(lang() === 'ar' ? 'en' : 'ar');
  if (state.fromGeo) state.originLabel = t('nearYou');
  renderStatic();
  renderChips();
  renderResults();
  if (state.selected) {
    const keepRoute = routeState;
    if (keepRoute) {
      // Re-open details underneath without dropping the route.
      routeState = null;
      openDetail(state.selected);
      routeState = keepRoute;
      $('#routeView').hidden = false;
      renderRoute();
      drawRoute();
    } else {
      openDetail(state.selected);
    }
  }
  updateTopInset();
}
$('#langBtn').addEventListener('click', switchLang);
$('#introLang').addEventListener('click', switchLang);

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

function updateTopInset() {
  const h = $('#topbar').getBoundingClientRect().height;
  document.documentElement.style.setProperty('--top-h', `${Math.round(h)}px`);
}
window.addEventListener('resize', () => { updateTopInset(); setSheet($('#sheet').dataset.state); map.invalidateSize(); });

// ---------------------------------------------------------------- Boot
async function boot() {
  setLang(detectLang());
  renderStatic();
  renderChips();
  setSheet('peek');
  updateTopInset();
  renderResults();

  const fromHash = readHash();
  if (fromHash) {
    $('#intro').hidden = true;
    state.radius = fromHash.r;
    $('#radiusSelect').value = String(fromHash.r);
    state.pendingPlaceKey = fromHash.p;
    setOrigin(fromHash.lat, fromHash.lon, fromHash.q || (lang() === 'ar' ? 'المكان ده' : 'this spot'), false);
    if (fromHash.q) { $('#searchInput').value = fromHash.q; fitSearchDir(); $('#searchClear').hidden = false; }
    load();
    return;
  }

  // If location permission was already granted, skip the intro.
  try {
    const perm = await navigator.permissions?.query({ name: 'geolocation' });
    if (perm && perm.state === 'granted') {
      $('#intro').hidden = true;
      locate();
      return;
    }
  } catch { /* permissions API not available */ }
}

boot();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

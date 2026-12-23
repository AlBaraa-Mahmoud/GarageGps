import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toPlaces, placeServices, placeWebsite, distanceMeters, buildOverpassQuery, formatDistance } from '../assets/js/data.js';

const origin = { lat: 30.0444, lon: 31.2357 };
const t = (k) => ({ km: 'km', m: 'm' }[k] || k);

test('distance is sane (Tahrir to Giza pyramids ~ 13 km)', () => {
  const d = distanceMeters(30.0444, 31.2357, 29.9792, 31.1342);
  assert.ok(d > 11000 && d < 14000, String(d));
});

test('places are sorted by distance, de-duplicated and need a known category', () => {
  const els = [
    { type: 'node', id: 1, lat: 30.06, lon: 31.24, tags: { shop: 'car_repair', name: 'Far' } },
    { type: 'node', id: 2, lat: 30.045, lon: 31.236, tags: { amenity: 'fuel' } },
    { type: 'node', id: 2, lat: 30.045, lon: 31.236, tags: { amenity: 'fuel' } },
    { type: 'way', id: 3, center: { lat: 30.05, lon: 31.24 }, tags: { amenity: 'car_wash' } },
    { type: 'node', id: 4, lat: 30.05, lon: 31.24, tags: { shop: 'bakery' } },
    { type: 'node', id: 5, lat: 30.05, lon: 31.24 },
  ];
  const places = toPlaces(els, origin);
  assert.deepEqual(places.map((p) => p.key), ['node/2', 'way/3', 'node/1']);
});

test('services only come from the map tags', () => {
  const [p] = toPlaces([{ type: 'node', id: 9, lat: 30.05, lon: 31.24, tags: { shop: 'car_repair', 'service:vehicle:oil_change': 'yes', 'service:vehicle:brakes': 'yes', 'service:vehicle:glass': 'no' } }], origin);
  assert.deepEqual(placeServices(p, 'en').services.sort(), ['Brakes', 'Oil change']);
  const [bare] = toPlaces([{ type: 'node', id: 10, lat: 30.05, lon: 31.24, tags: { shop: 'car_repair' } }], origin);
  assert.deepEqual(placeServices(bare, 'en').services, []);
});

test('fuel types are read from fuel:* tags', () => {
  const [p] = toPlaces([{ type: 'node', id: 11, lat: 30.05, lon: 31.24, tags: { amenity: 'fuel', 'fuel:octane_92': 'yes', 'fuel:diesel': 'yes', 'fuel:octane_95': 'no' } }], origin);
  assert.deepEqual(placeServices(p, 'en').fuels.sort(), ['92', 'Diesel']);
});

test('websites get a scheme and never become javascript: links', () => {
  assert.equal(placeWebsite({ website: 'example.com' }), 'https://example.com');
  assert.equal(placeWebsite({ website: 'javascript:alert(1)' }), 'https://javascript:alert(1)');
  assert.equal(placeWebsite({}), null);
});

test('overpass query covers every category', () => {
  const q = buildOverpassQuery(30, 31, 5000);
  for (const s of ['car_repair', 'tyres', 'car_parts', 'car_wash', 'fuel', 'charging_station', 'parking']) assert.ok(q.includes(s), s);
  assert.ok(q.includes('around:5000,30.000000,31.000000'));
});

test('distance formatting', () => {
  assert.equal(formatDistance(234, t), '230 m');
  assert.equal(formatDistance(1530, t), '1.5 km');
  assert.equal(formatDistance(12400, t), '12 km');
});

test('overpass falls back to the next server and caches the answer', async () => {
  const { fetchOverpass } = await import('../assets/js/data.js');
  const store = new Map();
  globalThis.sessionStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(url);
    if (calls.length === 1) return { ok: false, status: 429 };
    return { ok: true, json: async () => ({ elements: [{ type: 'node', id: 1 }] }) };
  };
  const a = await fetchOverpass('q-test');
  assert.equal(a.length, 1);
  assert.equal(calls.length, 2);
  await fetchOverpass('q-test');
  assert.equal(calls.length, 2, 'second call is served from the session cache');
});

test('unnamed places get their type and street, never an invented name', async () => {
  const { unnamedLabel, displayName } = await import('../assets/js/data.js');
  const [withStreet] = toPlaces([{ type: 'node', id: 20, lat: 30.05, lon: 31.24, tags: { shop: 'car_repair', 'addr:street': 'Makram Ebeid' } }], origin);
  assert.equal(unnamedLabel(withStreet, 'en'), 'Repair shop · Makram Ebeid');
  const [bare] = toPlaces([{ type: 'node', id: 21, lat: 30.05, lon: 31.24, tags: { amenity: 'parking' } }], origin);
  assert.equal(displayName(bare, 'ar'), 'جراج');
  assert.equal(displayName(bare, 'ar', 'شارع عباس العقاد'), 'جراج · قرب شارع عباس العقاد');
  const [branded] = toPlaces([{ type: 'node', id: 22, lat: 30.05, lon: 31.24, tags: { amenity: 'fuel', brand: 'Mobil' } }], origin);
  assert.equal(displayName(branded, 'en', 'X'), 'Mobil');
});

test('a named place comes before an unnamed one up to 200 m closer', () => {
  const near = 0.0009; // ~100 m
  const places = toPlaces([
    { type: 'node', id: 30, lat: origin.lat + near, lon: origin.lon, tags: { shop: 'car_repair' } },
    { type: 'node', id: 31, lat: origin.lat + near * 2, lon: origin.lon, tags: { shop: 'car_repair', name: 'Named' } },
    { type: 'node', id: 32, lat: origin.lat + near * 6, lon: origin.lon, tags: { shop: 'car_repair', name: 'Far named' } },
  ], origin);
  assert.deepEqual(places.map((p) => p.id), [31, 30, 32]);
});

test('street query asks for each place and the nearest named road', async () => {
  const { buildStreetQuery, parseStreets } = await import('../assets/js/data.js');
  const q = buildStreetQuery([{ type: 'node', id: 5 }, { type: 'way', id: 7 }, { type: 'node', id: 9 }]);
  assert.ok(q.includes('node(id:5,9);') && q.includes('way(id:7);') && q.includes('around.e:60'));
  const found = parseStreets([
    { type: 'node', id: 5 },
    { type: 'way', id: 100, tags: { highway: 'residential', name: 'شارع عباس العقاد', 'name:en': 'Abbas El Akkad' } },
    { type: 'way', id: 7 },
    { type: 'node', id: 9 },
    { type: 'way', id: 101, tags: { highway: 'primary', name: 'طريق النصر' } },
  ], 'en');
  assert.deepEqual(found, { 'node/5': 'Abbas El Akkad', 'node/9': 'طريق النصر' });
});

test('saved areas: keeps the last good results per ~1 km cell and radius', async () => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const { saveArea, savedArea } = await import('../assets/js/data.js');
  assert.equal(savedArea(30.0521, 31.3422, 2000), null);
  saveArea(30.0521, 31.3422, 2000, [{ id: 1 }]);
  assert.deepEqual(savedArea(30.0539, 31.3398, 2000).elements, [{ id: 1 }]);
  assert.equal(savedArea(30.0521, 31.3422, 5000), null);
  for (let i = 0; i < 8; i++) saveArea(31 + i, 30, 2000, [{ id: i }]);
  assert.equal(JSON.parse(store.get('garagegps.saved')).length, 6);
});

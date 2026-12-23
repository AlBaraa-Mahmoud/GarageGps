// Categories, OpenStreetMap queries (Overpass + Nominatim) and helpers that
// turn raw OSM tags into what the app shows. Only real map data is shown:
// nothing here invents a place, a service or an opening time.

export const CATEGORIES = [
  { id: 'repair', en: 'Repair', ar: 'صيانة', color: '#ff5e1a', icon: 'wrench', match: (t) => t.shop === 'car_repair' || t.craft === 'car_repair' },
  { id: 'tyres', en: 'Tyres', ar: 'كاوتش', color: '#7c5cff', icon: 'tyre', match: (t) => t.shop === 'tyres' },
  { id: 'parts', en: 'Parts', ar: 'قطع غيار', color: '#0ea5a4', icon: 'gear', match: (t) => t.shop === 'car_parts' },
  { id: 'wash', en: 'Car wash', ar: 'غسيل', color: '#2b8cff', icon: 'drop', match: (t) => t.amenity === 'car_wash' },
  { id: 'fuel', en: 'Fuel', ar: 'بنزينة', color: '#e0a100', icon: 'fuel', match: (t) => t.amenity === 'fuel' },
  { id: 'ev', en: 'EV charging', ar: 'شحن كهربا', color: '#16a34a', icon: 'bolt', match: (t) => t.amenity === 'charging_station' },
  { id: 'parking', en: 'Parking', ar: 'جراج', color: '#64748b', icon: 'parking', match: (t) => t.amenity === 'parking' },
];

export function categoryOf(tags) {
  return CATEGORIES.find((c) => c.match(tags)) || null;
}

// Overpass servers that allow browser requests. Tried in order on failure.
export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

export function buildOverpassQuery(lat, lon, radius) {
  const a = `(around:${Math.round(radius)},${lat.toFixed(6)},${lon.toFixed(6)})`;
  // Parking: only places that are public and are real lots/garages or have a
  // name, so roadside parking strips don't flood the list.
  return `[out:json][timeout:25];
(
  nwr["shop"="car_repair"]${a};
  nwr["craft"="car_repair"]${a};
  nwr["shop"="tyres"]${a};
  nwr["shop"="car_parts"]${a};
  nwr["amenity"="car_wash"]${a};
  nwr["amenity"="fuel"]${a};
  nwr["amenity"="charging_station"]${a};
  nwr["amenity"="parking"]["access"!~"^(private|no|customers|permissive_private)$"]["parking"~"^(multi-storey|underground|surface|rooftop)$"]["name"]${a};
  nwr["amenity"="parking"]["access"!~"^(private|no|customers)$"]["parking"~"^(multi-storey|underground|rooftop)$"]${a};
);
out center tags;`;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Run an Overpass query. Public servers are busy at times, so this tries each
 * server, then waits and tries them all once more. Answers are kept for the
 * session so moving back and forth doesn't ask again.
 */
export async function fetchOverpass(query, { signal } = {}) {
  const cacheKey = `garagegps.q.${hash(query)}`;
  try {
    const hit = sessionStorage.getItem(cacheKey);
    if (hit) return JSON.parse(hit);
  } catch { /* storage unavailable */ }

  let lastError;
  for (let round = 0; round < 2; round++) {
    if (round) await sleep(1500);
    for (const url of OVERPASS_ENDPOINTS) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      try {
        const res = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: query }), signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (!json || !Array.isArray(json.elements)) throw new Error('Bad response');
        try { sessionStorage.setItem(cacheKey, JSON.stringify(json.elements)); } catch { /* full */ }
        return json.elements;
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        lastError = err;
      }
    }
  }
  throw lastError || new Error('Overpass failed');
}

function hash(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (Math.imul(31, h) + str.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

const R = 6371000;
export function distanceMeters(lat1, lon1, lat2, lon2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

// Turn Overpass elements into places, de-duplicated and sorted by distance.
export function toPlaces(elements, origin) {
  const seen = new Set();
  const places = [];
  for (const el of elements) {
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    if (lat == null || lon == null || !el.tags) continue;
    const key = `${el.type}/${el.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const category = categoryOf(el.tags);
    if (!category) continue;
    places.push({
      key,
      type: el.type,
      id: el.id,
      lat,
      lon,
      tags: el.tags,
      category,
      distance: distanceMeters(origin.lat, origin.lon, lat, lon),
    });
  }
  places.sort((a, b) => a.distance - b.distance);
  return places;
}

export function placeName(place, lang) {
  const t = place.tags;
  return t[`name:${lang}`] || t.name || t.brand || t.operator || null;
}

export function placePhone(tags) {
  const raw = tags.phone || tags['contact:phone'] || tags['contact:mobile'] || tags.mobile;
  if (!raw) return null;
  return raw.split(/[;,]/)[0].trim();
}

export function placeWebsite(tags) {
  const raw = tags.website || tags['contact:website'] || tags.url;
  if (!raw) return null;
  const url = raw.split(';')[0].trim();
  if (!/^https?:\/\//i.test(url)) return `https://${url}`;
  return url;
}

export function placeAddress(tags, lang) {
  const street = tags[`addr:street:${lang}`] || tags['addr:street'];
  const parts = [];
  if (street) parts.push([tags['addr:housenumber'], street].filter(Boolean).join(' '));
  const area = tags['addr:suburb'] || tags['addr:district'] || tags['addr:city'];
  if (area) parts.push(area);
  if (!parts.length && tags['addr:full']) parts.push(tags['addr:full']);
  return parts.length ? parts.join(lang === 'ar' ? '، ' : ', ') : null;
}

// Labels for service:vehicle:* tags (the OSM way of listing a garage's services).
const SERVICE_LABELS = {
  air_conditioning: ['Air conditioning', 'تكييف'],
  alignment: ['Wheel alignment', 'ضبط زوايا'],
  wheel_alignment: ['Wheel alignment', 'ضبط زوايا'],
  balancing: ['Wheel balancing', 'ترصيص'],
  batteries: ['Batteries', 'بطاريات'],
  body_repair: ['Body repair', 'سمكرة'],
  brakes: ['Brakes', 'فرامل'],
  car_parts: ['Car parts', 'قطع غيار'],
  car_repair: ['General repair', 'صيانة عامة'],
  clutch: ['Clutch', 'دبرياج'],
  diagnostics: ['Diagnostics', 'كشف كمبيوتر'],
  diesel_repair: ['Diesel repair', 'صيانة ديزل'],
  electrical: ['Electrical', 'كهربا'],
  engine: ['Engine', 'موتور'],
  exhaust: ['Exhaust', 'شكمان'],
  glass: ['Glass', 'زجاج'],
  hybrid_repair: ['Hybrid repair', 'صيانة هايبرد'],
  inspection: ['Inspection', 'فحص'],
  insurance: ['Insurance', 'تأمين'],
  muffler: ['Muffler', 'شكمان'],
  new_car_sales: ['New car sales', 'بيع عربيات جديدة'],
  oil_change: ['Oil change', 'تغيير زيت'],
  painting: ['Painting', 'دوكو'],
  suspension: ['Suspension', 'عفشة'],
  transmission: ['Transmission', 'فتيس'],
  truck_repair: ['Truck repair', 'صيانة نقل'],
  tyres: ['Tyres', 'كاوتش'],
  used_car_sales: ['Used car sales', 'بيع عربيات مستعملة'],
  wheels: ['Wheels', 'جنوط'],
  car_wash: ['Car wash', 'غسيل'],
};

function humanize(key) {
  const s = key.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Services the place itself lists on the map. Returns [{label}] in the
 * chosen language. Empty if the map has none: we never fill in defaults.
 */
export function placeServices(place, lang) {
  const t = place.tags;
  const idx = lang === 'ar' ? 1 : 0;
  const out = [];
  const add = (key) => {
    const label = SERVICE_LABELS[key] ? SERVICE_LABELS[key][idx] : humanize(key);
    if (!out.includes(label)) out.push(label);
  };

  for (const [k, v] of Object.entries(t)) {
    const m = k.match(/^service:vehicle:(.+)$/);
    if (m && v !== 'no') add(m[1]);
  }
  // Older/simple tagging that still says what's on offer.
  if (t.service && ['repair', 'tyres', 'parts'].includes(place.category.id)) {
    t.service.split(';').map((s) => s.trim()).filter(Boolean).forEach((s) => add(s));
  }
  if (t['repair'] && t['repair'] !== 'no') add('car_repair');
  if (t.car_wash === 'yes' && place.category.id !== 'wash') add('car_wash');
  if (t.compressed_air === 'yes') out.push(lang === 'ar' ? 'منفاخ هوا' : 'Air pump');
  if (t.shop === 'convenience' || t['shop:convenience'] === 'yes') out.push(lang === 'ar' ? 'ماركت' : 'Shop');
  if (t.toilets === 'yes') out.push(lang === 'ar' ? 'حمامات' : 'Toilets');

  // Fuel types.
  const fuels = [];
  const fuelNames = {
    octane_80: '80', octane_92: '92', octane_95: '95', octane_98: '98', diesel: lang === 'ar' ? 'سولار' : 'Diesel',
    cng: lang === 'ar' ? 'غاز طبيعي' : 'CNG', lpg: lang === 'ar' ? 'غاز' : 'LPG', electricity: lang === 'ar' ? 'كهربا' : 'Electric',
  };
  for (const [k, v] of Object.entries(t)) {
    const m = k.match(/^fuel:(.+)$/);
    if (m && v === 'yes') fuels.push(fuelNames[m[1]] || humanize(m[1]));
  }

  // EV sockets.
  const sockets = [];
  for (const [k, v] of Object.entries(t)) {
    const m = k.match(/^socket:([a-z0-9_]+)$/i);
    if (m && v && v !== 'no' && v !== '0') sockets.push(humanize(m[1]).replace('Type2', 'Type 2'));
  }

  return { services: out, fuels, sockets };
}

/** Key facts table rows, only from tags that exist. */
export function placeFacts(place, lang, t) {
  const tags = place.tags;
  const rows = [];
  const yn = (v) => (v === 'yes' ? t('yes') : v === 'no' ? t('no') : v);
  if (tags.brand) rows.push([t('brand'), tags.brand]);
  if (tags.operator && tags.operator !== tags.brand) rows.push([t('operator'), tags.operator]);
  if (place.category.id === 'parking') {
    const types = {
      'multi-storey': lang === 'ar' ? 'جراج أدوار' : 'Multi-storey',
      underground: lang === 'ar' ? 'جراج تحت الأرض' : 'Underground',
      surface: lang === 'ar' ? 'ساحة' : 'Surface lot',
      rooftop: lang === 'ar' ? 'على السطح' : 'Rooftop',
    };
    if (tags.parking) rows.push([t('parkingType'), types[tags.parking] || humanize(tags.parking)]);
    if (tags.capacity) rows.push([t('capacity'), tags.capacity]);
    if (tags.covered) rows.push([t('covered'), yn(tags.covered)]);
  }
  if (tags.fee) rows.push([t('fee'), tags.fee === 'no' ? t('free') : tags.fee === 'yes' ? t('paid') : tags.fee]);
  if (tags.charge) rows.push([t('fee'), tags.charge]);
  if (tags.wheelchair) rows.push([t('wheelchair'), yn(tags.wheelchair)]);
  const pays = Object.entries(tags)
    .filter(([k, v]) => k.startsWith('payment:') && v === 'yes')
    .map(([k]) => humanize(k.slice(8)));
  if (pays.length) rows.push([t('payment'), pays.join(', ')]);
  return rows;
}

// Nominatim search for a city/area/street. Called only when the user submits.
export async function searchPlaces(q, lang, { signal } = {}) {
  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.search = new URLSearchParams({ q, format: 'jsonv2', limit: '6', 'accept-language': lang === 'ar' ? 'ar,en' : 'en' });
  const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const list = await res.json();
  return list.map((r) => ({
    name: r.display_name,
    short: r.name || r.display_name.split(',')[0],
    lat: Number(r.lat),
    lon: Number(r.lon),
  }));
}

export function formatDistance(m, t) {
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)} ${t('m')}`;
  const km = m / 1000;
  return `${km < 10 ? km.toFixed(1) : Math.round(km)} ${t('km')}`;
}

export function directionsUrl(place) {
  return `https://www.google.com/maps/dir/?api=1&destination=${place.lat},${place.lon}`;
}

export function osmUrl(place) {
  return `https://www.openstreetmap.org/${place.type}/${place.id}`;
}

// In-app driving directions from OpenStreetMap routing (OSRM), no key needed.
// Turn-by-turn text is built here in English or Arabic from OSRM's maneuvers.
import { fetchWithTimeout } from './data.js?v=13';

export const ROUTERS = [
  'https://routing.openstreetmap.de/routed-car/route/v1/driving',
  'https://router.project-osrm.org/route/v1/driving',
];

export async function fetchRoute(from, to, { signal } = {}) {
  const coords = `${from.lon.toFixed(6)},${from.lat.toFixed(6)};${to.lon.toFixed(6)},${to.lat.toFixed(6)}`;
  let lastError;
  for (const base of ROUTERS) {
    try {
      const res = await fetchWithTimeout(`${base}/${coords}?overview=full&geometries=geojson&steps=true`, { signal }, 12000);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json.code !== 'Ok' || !json.routes?.length) {
        const err = new Error(json.code || 'NoRoute');
        err.noRoute = json.code === 'NoRoute';
        throw err;
      }
      return toRoute(json.routes[0]);
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      lastError = err;
      if (err.noRoute) break;
    }
  }
  throw lastError || new Error('Routing failed');
}

export function toRoute(r) {
  const steps = [];
  for (const leg of r.legs || []) {
    for (const s of leg.steps || []) {
      steps.push({
        type: s.maneuver.type,
        modifier: s.maneuver.modifier || '',
        exit: s.maneuver.exit,
        bearing: s.maneuver.bearing_after,
        location: [s.maneuver.location[1], s.maneuver.location[0]],
        name: s.name || '',
        ref: s.ref || '',
        distance: s.distance,
        duration: s.duration,
      });
    }
  }
  return {
    distance: r.distance,
    duration: r.duration,
    line: r.geometry.coordinates.map(([lon, lat]) => [lat, lon]),
    steps: mergeSteps(steps),
  };
}

// OSRM often returns "new name" / "continue straight" steps that read as noise;
// fold them into the step before so the list stays short.
function mergeSteps(steps) {
  const out = [];
  for (const s of steps) {
    const prev = out[out.length - 1];
    const quiet = (s.type === 'new name' || (s.type === 'continue' && (s.modifier === 'straight' || !s.modifier)))
      && prev;
    if (quiet) {
      prev.distance += s.distance;
      prev.duration += s.duration;
    } else {
      out.push({ ...s });
    }
  }
  return out;
}

const DIRS_EN = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
const DIRS_AR = ['الشمال', 'الشمال الشرقي', 'الشرق', 'الجنوب الشرقي', 'الجنوب', 'الجنوب الغربي', 'الغرب', 'الشمال الغربي'];
const compass = (b, lang) => (lang === 'ar' ? DIRS_AR : DIRS_EN)[Math.round(((b % 360) + 360) % 360 / 45) % 8];

const TURN = {
  en: {
    uturn: 'Make a U-turn', 'sharp right': 'Turn sharp right', right: 'Turn right', 'slight right': 'Bear right',
    straight: 'Go straight', 'slight left': 'Bear left', left: 'Turn left', 'sharp left': 'Turn sharp left',
  },
  ar: {
    uturn: 'اعمل يو تيرن', 'sharp right': 'لف يمين على طول', right: 'لف يمين', 'slight right': 'خليك يمين',
    straight: 'كمّل على طول', 'slight left': 'خليك شمال', left: 'لف شمال', 'sharp left': 'لف شمال على طول',
  },
};
const SIDE = { en: { right: 'right', left: 'left' }, ar: { right: 'اليمين', left: 'الشمال' } };
const sideOf = (m) => (m.includes('left') ? 'left' : 'right');

/** One line of turn-by-turn text for a step, in English or Arabic. */
export function stepText(step, lang, destName) {
  const ar = lang === 'ar';
  const road = step.name || step.ref;
  const onto = road ? (ar ? ` على ${road}` : ` onto ${road}`) : '';
  const turn = TURN[ar ? 'ar' : 'en'][step.modifier] || TURN[ar ? 'ar' : 'en'].straight;
  switch (step.type) {
    case 'depart':
      return ar
        ? `اتحرك ناحية ${compass(step.bearing, 'ar')}${road ? ` على ${road}` : ''}`
        : `Head ${compass(step.bearing, 'en')}${road ? ` on ${road}` : ''}`;
    case 'arrive':
      return ar ? `وصلت${destName ? ` لـ ${destName}` : ''}` : `Arrive at ${destName || 'your destination'}`;
    case 'roundabout':
    case 'rotary':
      if (step.exit) return ar ? `ادخل الدوران واطلع من المخرج رقم ${step.exit}${onto}` : `At the roundabout, take exit ${step.exit}${onto}`;
      return ar ? `ادخل الدوران${onto}` : `Enter the roundabout${onto}`;
    case 'exit roundabout':
    case 'exit rotary':
      return ar ? `اطلع من الدوران${onto}` : `Exit the roundabout${onto}`;
    case 'fork':
      return ar ? `خليك ناحية ${SIDE.ar[sideOf(step.modifier)]} عند التفريعة${onto}` : `Keep ${sideOf(step.modifier)} at the fork${onto}`;
    case 'merge':
      return ar ? `ادخل في الطريق من ${SIDE.ar[sideOf(step.modifier)]}${onto}` : `Merge ${sideOf(step.modifier)}${onto}`;
    case 'on ramp':
      return ar ? `خد الطلعة اللي على ${SIDE.ar[sideOf(step.modifier)]}${onto}` : `Take the ramp on the ${sideOf(step.modifier)}${onto}`;
    case 'off ramp':
      return ar ? `خد المخرج اللي على ${SIDE.ar[sideOf(step.modifier)]}${onto}` : `Take the exit on the ${sideOf(step.modifier)}${onto}`;
    case 'end of road':
      return ar ? `في آخر الشارع ${turn}${onto}` : `At the end of the road, ${turn.toLowerCase()}${onto}`;
    default:
      return `${turn}${onto}`;
  }
}

/** Which arrow to draw for a step. */
export function stepIcon(step) {
  if (step.type === 'depart') return 'start';
  if (step.type === 'arrive') return 'flag';
  if (step.type.includes('roundabout') || step.type.includes('rotary')) return 'roundabout';
  if (step.modifier === 'uturn') return 'uturn';
  return step.modifier || 'straight';
}

export function formatDuration(sec, lang) {
  const min = Math.max(1, Math.round(sec / 60));
  if (min < 60) return lang === 'ar' ? `${min} دقيقة` : `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (lang === 'ar') return m ? `${h} س ${m} د` : `${h} ساعة`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

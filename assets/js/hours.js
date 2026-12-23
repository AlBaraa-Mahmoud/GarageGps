// A small parser for the common forms of the OpenStreetMap `opening_hours` tag.
// It covers "24/7", day ranges ("Mo-Fr", "Sa-Th"), day lists ("Mo,We"),
// time ranges (including ones that run past midnight) and "off"/"closed".
// Anything it doesn't understand returns null, so the app shows the raw text
// instead of guessing whether a place is open.

const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

function dayIndex(token) {
  return DAYS.indexOf(token);
}

// "Mo-Fr,Su" -> [0,1,2,3,4,6]. Wraps around the week for "Sa-Th".
function parseDays(spec) {
  const days = new Set();
  for (const part of spec.split(',')) {
    const p = part.trim();
    if (!p) continue;
    const range = p.match(/^([A-Z][a-z])\s*-\s*([A-Z][a-z])$/);
    if (range) {
      const a = dayIndex(range[1]);
      const b = dayIndex(range[2]);
      if (a < 0 || b < 0) return null;
      let i = a;
      for (let guard = 0; guard < 7; guard++) {
        days.add(i);
        if (i === b) break;
        i = (i + 1) % 7;
      }
      continue;
    }
    const single = dayIndex(p);
    if (single < 0) return null;
    days.add(single);
  }
  return days.size ? [...days] : null;
}

function toMinutes(hhmm) {
  const m = hhmm.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59) return null;
  return h * 60 + min;
}

// "08:00-12:00,14:00-02:00" -> [[480,720],[840,1560]]
function parseTimes(spec) {
  const out = [];
  for (const part of spec.split(',')) {
    const m = part.trim().match(/^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/);
    if (!m) return null;
    const start = toMinutes(m[1]);
    let end = toMinutes(m[2]);
    if (start === null || end === null) return null;
    if (end <= start) end += 24 * 60; // runs past midnight
    out.push([start, end]);
  }
  return out.length ? out : null;
}

/**
 * Parse an opening_hours value into a weekly schedule.
 * Returns { always: true } for 24/7, an array of 7 day entries
 * (each a list of [startMin, endMin]), or null if not understood.
 */
export function parseOpeningHours(value) {
  if (!value || typeof value !== 'string') return null;
  const text = value.trim();
  if (/^24\/7$/.test(text)) return { always: true };

  const week = Array.from({ length: 7 }, () => []);
  const rules = text.split(';').map((r) => r.trim()).filter(Boolean);
  if (!rules.length) return null;

  for (const rule of rules) {
    // Public / school holiday rules can't be evaluated without a calendar; skip them.
    if (/^(PH|SH)\b/.test(rule)) continue;

    let m = rule.match(/^([A-Za-z,\s-]+?)\s+(off|closed)$/i);
    if (m) {
      const days = parseDays(m[1].replace(/\s+/g, ''));
      if (!days) return null;
      days.forEach((d) => { week[d] = []; });
      continue;
    }

    m = rule.match(/^([A-Z][a-z][A-Za-z,\s-]*?)\s+([\d:,\s-]+)$/);
    let days;
    let timesSpec;
    if (m) {
      days = parseDays(m[1].replace(/\s+/g, ''));
      timesSpec = m[2];
    } else if (/^[\d:,\s-]+$/.test(rule)) {
      days = [0, 1, 2, 3, 4, 5, 6];
      timesSpec = rule;
    } else {
      return null;
    }
    if (!days) return null;
    const times = parseTimes(timesSpec.replace(/\s+/g, ''));
    if (!times) return null;
    // A later rule for the same day replaces an earlier one, as in the OSM spec.
    days.forEach((d) => { week[d] = times.slice(); });
  }
  return { week };
}

// JS getDay(): 0 = Sunday. OSM index: 0 = Monday.
function osmDay(date) {
  return (date.getDay() + 6) % 7;
}

/**
 * Is the place open at `date`? Returns true, false, or null (unknown).
 */
export function isOpenAt(value, date = new Date()) {
  const parsed = parseOpeningHours(value);
  if (!parsed) return null;
  if (parsed.always) return true;
  const now = date.getHours() * 60 + date.getMinutes();
  const today = osmDay(date);
  const yesterday = (today + 6) % 7;

  for (const [s, e] of parsed.week[today]) {
    if (now >= s && now < e) return true;
  }
  // Ranges from yesterday that run past midnight.
  for (const [s, e] of parsed.week[yesterday]) {
    if (e > 1440 && now < e - 1440) return true;
  }
  return false;
}

export const OSM_DAYS = DAYS;

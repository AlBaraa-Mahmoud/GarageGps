import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseOpeningHours, isOpenAt } from '../assets/js/hours.js';

// Helper: a Date on a given weekday (0 = Monday) at hh:mm, local time.
function at(osmDay, hh, mm = 0) {
  const d = new Date(2026, 11, 21 + osmDay, hh, mm); // 2026-12-21 is a Monday
  return d;
}

test('24/7 is always open', () => {
  assert.equal(isOpenAt('24/7', at(3, 3)), true);
});

test('weekday range', () => {
  const oh = 'Mo-Fr 08:00-17:00';
  assert.equal(isOpenAt(oh, at(0, 9)), true);
  assert.equal(isOpenAt(oh, at(0, 17)), false);
  assert.equal(isOpenAt(oh, at(5, 10)), false);
});

test('Egyptian week Sa-Th wraps around', () => {
  const oh = 'Sa-Th 09:00-21:00; Fr off';
  assert.equal(isOpenAt(oh, at(5, 10)), true);  // Saturday
  assert.equal(isOpenAt(oh, at(3, 20)), true);  // Thursday
  assert.equal(isOpenAt(oh, at(4, 12)), false); // Friday
});

test('range past midnight', () => {
  const oh = 'Mo-Su 18:00-02:00';
  assert.equal(isOpenAt(oh, at(1, 23)), true);
  assert.equal(isOpenAt(oh, at(2, 1, 30)), true);
  assert.equal(isOpenAt(oh, at(2, 3)), false);
});

test('split hours and day lists', () => {
  const oh = 'Mo,We 09:00-12:00,14:00-18:00';
  assert.equal(isOpenAt(oh, at(2, 15)), true);
  assert.equal(isOpenAt(oh, at(2, 13)), false);
  assert.equal(isOpenAt(oh, at(1, 10)), false);
});

test('time only means every day', () => {
  assert.equal(isOpenAt('08:00-20:00', at(6, 12)), true);
});

test('unknown formats return null, never a guess', () => {
  assert.equal(parseOpeningHours('by appointment'), null);
  assert.equal(isOpenAt('sunrise-sunset', at(0, 12)), null);
  assert.equal(isOpenAt('', at(0, 12)), null);
  assert.equal(isOpenAt('Mo-Fr 08:00-12:00 "call first"', at(0, 9)), null);
});

test('later rule overrides earlier one for the same day', () => {
  const oh = 'Mo-Su 08:00-20:00; Fr 14:00-20:00';
  assert.equal(isOpenAt(oh, at(4, 10)), false);
  assert.equal(isOpenAt(oh, at(4, 15)), true);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toRoute, stepText, stepIcon, formatDuration } from '../assets/js/route.js';

const osrm = {
  distance: 2450, duration: 420,
  geometry: { coordinates: [[31.34, 30.05], [31.341, 30.051], [31.345, 30.055]] },
  legs: [{ steps: [
    { maneuver: { type: 'depart', bearing_after: 0, location: [31.34, 30.05] }, name: 'Abbas El Akkad', distance: 300, duration: 60 },
    { maneuver: { type: 'new name', modifier: 'straight', location: [31.341, 30.051] }, name: 'Abbas El Akkad', distance: 200, duration: 30 },
    { maneuver: { type: 'turn', modifier: 'right', location: [31.341, 30.052] }, name: 'Makram Ebeid', distance: 900, duration: 160 },
    { maneuver: { type: 'roundabout', modifier: 'right', exit: 2, location: [31.343, 30.053] }, name: '', distance: 800, duration: 120 },
    { maneuver: { type: 'arrive', location: [31.345, 30.055] }, name: '', distance: 0, duration: 0 },
  ] }],
};

test('OSRM route becomes lat/lon line and merged steps', () => {
  const r = toRoute(osrm);
  assert.deepEqual(r.line[0], [30.05, 31.34]);
  assert.equal(r.steps.length, 4, 'the "new name" step folds into the one before');
  assert.equal(r.steps[0].distance, 500);
});

test('step text in English and Arabic', () => {
  const [dep, turn, rb, arr] = toRoute(osrm).steps;
  assert.equal(stepText(dep, 'en'), 'Head north on Abbas El Akkad');
  assert.equal(stepText(turn, 'en'), 'Turn right onto Makram Ebeid');
  assert.equal(stepText(turn, 'ar'), 'لف يمين على Makram Ebeid');
  assert.equal(stepText(rb, 'en'), 'At the roundabout, take exit 2');
  assert.equal(stepText(arr, 'ar', 'جراج'), 'وصلت لـ جراج');
  assert.equal(stepIcon(rb), 'roundabout');
  assert.equal(stepIcon(turn), 'right');
});

test('durations', () => {
  assert.equal(formatDuration(420, 'en'), '7 min');
  assert.equal(formatDuration(5400, 'en'), '1 h 30 min');
  assert.equal(formatDuration(3600, 'ar'), '1 ساعة');
});

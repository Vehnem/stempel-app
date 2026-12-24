import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  checkIn, createBackup, distance, formatDistance, mergeCollected, parseBackup, selectStamps,
} from '../public/core.js';

const spot = { id: 't-1', number: 1, name: 'Große Höhle', lat: 50.84, lon: 10.38 };
const north = (metres, accuracy = 10) => ({ lat: spot.lat + metres / 111195, lon: spot.lon, accuracy });

test('distance matches a known pair (Eisenach–Erfurt, about 49 km)', () => {
  const d = distance({ lat: 50.9747, lon: 10.3193 }, { lat: 50.9787, lon: 11.0328 });
  assert.ok(Math.abs(d - 49950) < 500, String(d));
});

test('check-in needs both proximity and a precise fix', () => {
  assert.equal(checkIn(spot, north(0)).result, 'ok');
  assert.equal(checkIn(spot, north(99)).result, 'ok');
  assert.equal(checkIn(spot, north(105)).result, 'far');
  assert.equal(checkIn(spot, north(5000)).result, 'far');
  assert.equal(checkIn(spot, north(50, 800)).result, 'inaccurate');
  assert.equal(checkIn(spot, north(5000, 800)).result, 'far');
});

test('distances read naturally', () => {
  assert.equal(formatDistance(84), '80 m');
  assert.equal(formatDistance(996), '1,0 km');
  assert.equal(formatDistance(9960), '10 km');
});

test('search folds umlauts, matches numbers and sorts by distance', () => {
  const far = { id: 't-12', number: 12, name: 'Turm', lat: 51, lon: 11 };
  const all = [far, spot];
  assert.deepEqual(selectStamps(all, {}, { query: 'GROSSE hohle' }), [spot]);
  assert.deepEqual(selectStamps(all, {}, { query: '12' }), [far]);
  assert.deepEqual(selectStamps(all, {}, { position: north(0) }), [spot, far]);
  assert.deepEqual(selectStamps(all, { 't-1': {} }, { state: 'open' }), [far]);
  assert.deepEqual(selectStamps(all, { 't-1': {} }, { state: 'done' }), [spot]);
});

test('a backup survives the round trip and merging keeps the first visit', () => {
  const mine = { 't-1': { at: '2026-05-01T10:00:00.000Z' }, 't-2': { at: '2026-05-02T10:00:00.000Z' } };
  assert.deepEqual(parseBackup(createBackup(mine)), mine);
  const other = { 't-1': { at: '2026-04-01T10:00:00.000Z' }, 't-2': { at: '2026-06-01T10:00:00.000Z' }, 'n-9': { at: '2026-06-01T10:00:00.000Z' } };
  assert.deepEqual(mergeCollected(mine, other), { 't-1': other['t-1'], 't-2': mine['t-2'], 'n-9': other['n-9'] });
});

test('foreign or damaged files are refused, bad entries dropped', () => {
  for (const bad of ['', '{', 'null', '[]', '{"app":"x"}', '{"app":"stempel-app","version":2,"collected":{}}']) {
    assert.throws(() => parseBackup(bad));
  }
  const mixed = '{"app":"stempel-app","version":1,"collected":{"t-1":{"at":"nope"},"__proto__":{"at":"2026-01-01"},"t-3":{"at":"2026-01-01"}}}';
  assert.deepEqual(Object.keys(parseBackup(mixed)), ['t-3']);
});

test('shipped stamp data is complete and unique', () => {
  const { stamps } = JSON.parse(readFileSync(new URL('../public/data/stamps.json', import.meta.url)));
  assert.ok(stamps.length >= 433);
  assert.equal(new Set(stamps.map((s) => s.id)).size, stamps.length);
  for (const s of stamps) {
    assert.ok(s.name && s.lat > 50 && s.lat < 52 && s.lon > 9.5 && s.lon < 13, s.id);
  }
});

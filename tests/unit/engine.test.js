import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { O, SECTION_ORDER, LAYOUT_VERSION, MAX_READINGS, MAX_CELLS, TAUS, encode, decode } from '../../site/src/engine/layout.js';
import { validateScenario } from '../../site/src/engine/scenario.js';
import { CASES } from '../../site/src/data/cases.js';

const bytes = readFileSync(new URL('../../site/public/damprint.wasm', import.meta.url));
const { instance, module } = await WebAssembly.instantiate(bytes, {});
const e = instance.exports;
const input = () => new Float64Array(e.memory.buffer, e.inputPtr(), e.inputLen());
const output = () => new Float64Array(e.memory.buffer, e.outputPtr(), e.outputLen());

test('the module imports nothing', () => {
  assert.deepEqual(WebAssembly.Module.imports(module), []);
});

test('JS and Zig agree on the buffer layout', () => {
  assert.equal(e.layoutVersion(), LAYOUT_VERSION);
  assert.equal(e.maxReadings(), MAX_READINGS);
  assert.equal(e.maxCells(), MAX_CELLS);
  SECTION_ORDER.forEach((k, i) => assert.equal(e.sectionOffset(i), O[k], k));
  TAUS.forEach((t, i) => assert.equal(e.tauAt(i), t));
  assert.equal(e.tauAt(-1), -1);
  assert.equal(e.tauAt(99), -1);
});

test('each worked case gets the cause it was made with', () => {
  for (const c of CASES) {
    encode(c.scenario, input());
    assert.equal(e.run(), 0);
    const r = decode(output(), c.scenario.readings.length);
    const best = ['leak', 'rising', 'condensation', 'dry'][r.modelProb.indexOf(Math.max(...r.modelProb))];
    assert.equal(best, c.cause, c.id);
    const sum = r.modelProb.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 1e-9);
    const mapSum = r.leakMap.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(mapSum - 1) < 1e-6);
  }
});

test('the leak cases put the hole over the real source', () => {
  const truths = { shower: [1.45, 0.95], upstairs: [2.4, 2.45] };
  for (const [id, [x, y]] of Object.entries(truths)) {
    const c = CASES.find((k) => k.id === id);
    encode(c.scenario, input());
    e.run();
    const h = decode(output(), c.scenario.readings.length).hole;
    assert.ok(x >= h.x0 - 0.05 && x <= h.x1 + 0.05 && y >= h.y0 - 0.05 && y <= h.y1 + 0.05, `${id}: ${JSON.stringify(h)}`);
  }
});

test('the engine refuses bad input on its own, whatever the page sends', () => {
  const base = validateScenario(CASES[0].scenario).scenario;
  const cases = [
    [(b) => { b[0] = NaN; }, -1],
    [(b) => { b[1] = 1e9; }, -1],
    [(b) => { b[2] = 7; }, -2],
    [(b) => { b[2] = 0.5; }, -2],
    [(b) => { b[3] = 0; }, -3],
    [(b) => { b[18 + 2] = -5; }, -4],
    [(b) => { b[18 + 3] = Infinity; }, -4],
    [(b) => { b[17] = MAX_READINGS + 1; }, -5],
    [(b) => { b[17] = 2.5; }, -5],
    [(b) => { b[17] = -1; }, -5],
    [(b) => { b[17] = 2; }, -6],
    [(b) => { b[7] = 1; b.set([1, 1, 1.02, 2], 8); }, -7],
    [(b) => { b[4] = 2; }, -8],
  ];
  for (const [mutate, code] of cases) {
    const b = input();
    encode(base, b);
    mutate(b);
    assert.equal(e.run(), code, mutate.toString());
  }
});

test('the synthetic generator validates its arguments', () => {
  const b = input();
  encode(validateScenario(CASES[0].scenario).scenario, b);
  assert.equal(e.synthLeak(1, 1, 10, 1, 0, 1, 3), 0);
  assert.equal(e.synthLeak(1, 1, 10, 1, 9, 1, 3), -9);
  assert.equal(e.synthLeak(1, 1, 1e6, 1, 0, 1, 3), -9);
  assert.equal(e.synthLeak(NaN, 1, 10, 1, 0, 1, 3), -9);
  assert.equal(e.synthLeak(1, 1, 10, 1, 0, -1, 3), -9);
});

test('the largest valid input finishes in reasonable time', () => {
  const readings = Array.from({ length: MAX_READINGS }, (_, k) => ({ x: (k * 0.731) % 8, y: (k * 0.377) % 4, value: k % 7 === 0 ? 100 : 0, day: 30 }));
  const v = validateScenario({ wall: { width: 8, height: 4, material: 1, meterSd: 0.3, external: true, coldLeft: true, coldRight: true }, readings });
  assert.equal(v.ok, true, v.errors.join());
  encode(v.scenario, input());
  const t = performance.now();
  assert.equal(e.run(), 0);
  const ms = performance.now() - t;
  const r = decode(output(), MAX_READINGS);
  assert.ok(r.modelProb.every(Number.isFinite));
  assert.ok(ms < 20000, `took ${ms} ms`);
});

test('fuzz: random raw buffers never crash the engine', () => {
  let s = 12345;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  const weird = [NaN, Infinity, -Infinity, -0, 0, 1, -1, 0.5, 1e308, -1e308, 5e-324, 2, 80, 81, 3];
  const pick = () => (rnd() < 0.5 ? weird[Math.floor(rnd() * weird.length)] : (rnd() - 0.3) * 12);
  for (let i = 0; i < 300; i++) {
    const b = input();
    b.fill(0);
    for (let k = 0; k < 18 + 4 * 6; k++) b[k] = pick();
    if (rnd() < 0.5) { b[0] = 3; b[1] = 2.4; b[2] = 0; b[3] = 1.2; b[17] = 3 + Math.floor(rnd() * 4); for (const k of [4, 5, 6, 7, 12]) b[k] = rnd() < 0.5 ? 0 : 1; }
    const rc = e.run();
    assert.ok(Number.isInteger(rc) && rc <= 0 && rc >= -9, `rc ${rc}`);
    if (rc === 0) assert.ok(decode(output(), b[17]).modelProb.every(Number.isFinite));
  }
});

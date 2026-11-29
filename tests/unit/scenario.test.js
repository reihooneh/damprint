import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateScenario, parseScenarioJson, toHash, fromHash, LIMITS } from '../../site/src/engine/scenario.js';
import { CASES } from '../../site/src/data/cases.js';

const wall = { width: 3, height: 2.4, material: 0, meterSd: 1.2 };
const three = [{ x: 1, y: 1, value: 20, day: 0 }, { x: 2, y: 1, value: 12, day: 0 }, { x: 1.5, y: 0.5, value: 14, day: 2 }];

test('a well-formed scenario passes and is copied, not shared', () => {
  const raw = { wall, readings: three };
  const v = validateScenario(raw);
  assert.equal(v.ok, true, v.errors.join());
  assert.notEqual(v.scenario.readings[0], raw.readings[0]);
  assert.equal(v.scenario.wall.window, null);
});

test('every bundled case is valid', () => {
  for (const c of CASES) assert.equal(validateScenario(c.scenario).ok, true, c.id);
});

test('non-finite, out-of-range and wrongly typed numbers are refused', () => {
  for (const bad of [NaN, Infinity, -1, 101, '1e400', {}, [], null, true, '0x10']) {
    const v = validateScenario({ wall, readings: [{ ...three[0], value: bad }, three[1], three[2]] });
    assert.equal(v.ok, false, `value ${String(bad)} accepted`);
  }
  assert.equal(validateScenario({ wall: { ...wall, width: 9 }, readings: three }).ok, false);
  assert.equal(validateScenario({ wall: { ...wall, material: 1.5 }, readings: three }).ok, false);
  assert.equal(validateScenario({ wall: { ...wall, material: '0' }, readings: three }).ok, false);
  assert.equal(validateScenario({ wall: { ...wall, meterSd: 0 }, readings: three }).ok, false);
  assert.equal(validateScenario({ wall, readings: [{ ...three[0], day: 31 }, three[1], three[2]] }).ok, false);
  assert.equal(validateScenario({ wall, readings: [{ ...three[0], x: 3.01 }, three[1], three[2]] }).ok, false);
});

test('unknown fields are dropped (no prototype pollution through JSON)', () => {
  const text = '{"wall":{"width":3,"height":2.4,"material":0,"__proto__":{"polluted":1},"onload":"x"},"readings":[{"x":1,"y":1,"value":20,"constructor":{"prototype":{"bad":1}}},{"x":2,"y":1,"value":12},{"x":1.5,"y":0.5,"value":14}],"extra":"<script>"}';
  const v = parseScenarioJson(text);
  assert.equal(v.ok, true, v.errors.join());
  assert.deepEqual(Object.keys(v.scenario).sort(), ['readings', 'wall']);
  assert.equal(Object.keys(v.scenario.readings[0]).sort().join(), 'day,value,x,y');
  assert.equal({}.polluted, undefined);
  assert.equal({}.bad, undefined);
});

test('the reading cap is enforced and errors stay short', () => {
  const many = Array.from({ length: LIMITS.readings + 1 }, (_, k) => ({ x: (k % 10) * 0.3, y: 1, value: 15, day: 0 }));
  const v = validateScenario({ wall, readings: many });
  assert.equal(v.ok, false);
  assert.ok(v.errors.length <= 12);
  const junk = Array.from({ length: 5000 }, () => ({ x: 'a' }));
  const j = validateScenario({ wall, readings: junk });
  assert.equal(j.ok, false);
  assert.ok(j.errors.length <= 12);
});

test('readings inside the window are refused', () => {
  const v = validateScenario({ wall: { ...wall, window: { x0: 0.5, y0: 0.5, x1: 1.5, y1: 1.5 } }, readings: three });
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => /window/.test(e)));
});

test('oversized and malformed JSON is refused without throwing', () => {
  assert.equal(parseScenarioJson('x'.repeat(LIMITS.jsonBytes + 1)).ok, false);
  assert.equal(parseScenarioJson('{"wall":').ok, false);
  assert.equal(parseScenarioJson('[]').ok, false);
  assert.equal(parseScenarioJson('null').ok, false);
  assert.equal(parseScenarioJson(12).ok, false);
  const deep = '['.repeat(5000) + ']'.repeat(5000);
  assert.equal(parseScenarioJson(deep).ok, false);
});

test('share links round-trip and reject tampering', () => {
  const scn = validateScenario({ wall, readings: three }).scenario;
  const h = toHash(scn);
  assert.match(h, /^s=[A-Za-z0-9_-]+$/);
  const back = fromHash(`#${h}`);
  assert.equal(back.ok, true);
  assert.deepEqual(back.scenario, scn);
  assert.equal(fromHash('#s=%3Cscript%3E'), null);
  assert.equal(fromHash('#other'), null);
  assert.equal(fromHash(`#s=${'A'.repeat(LIMITS.hashBytes + 10)}`).ok, false);
  assert.equal(fromHash('#s=____').ok, false);
});

test('fuzz: validation never throws on random JSON-like values', () => {
  let s = 99;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  const atoms = [null, true, false, 0, -1, 1e999, NaN, '', 'x', '3', [], {}, '<b>', '__proto__'];
  const gen = (d) => {
    const r = rnd();
    if (d > 3 || r < 0.4) return atoms[Math.floor(rnd() * atoms.length)];
    if (r < 0.7) return Array.from({ length: Math.floor(rnd() * 5) }, () => gen(d + 1));
    const o = {};
    for (const k of ['wall', 'readings', 'width', 'height', 'material', 'x', 'y', 'value', 'day', 'window', 'pipe', 'x0', 'y1']) if (rnd() < 0.4) o[k] = gen(d + 1);
    return o;
  };
  for (let i = 0; i < 2000; i++) {
    const v = validateScenario(gen(0));
    assert.equal(typeof v.ok, 'boolean');
    if (v.ok) assert.ok(v.scenario.readings.length >= 3);
  }
});

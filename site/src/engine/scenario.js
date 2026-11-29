// Everything that comes in from a person (the form, a pasted file, a shared
// link) passes through here before it reaches the engine. Unknown fields are
// dropped, numbers are checked to be finite and in range, sizes are capped.

import { MAX_READINGS } from './layout.js';

export const LIMITS = Object.freeze({
  width: [0.5, 8], height: [0.5, 4], meterSd: [0.3, 6], value: [0, 100], day: [0, 30],
  readings: MAX_READINGS, jsonBytes: 64 * 1024, hashBytes: 12 * 1024,
});

export const MATERIALS = Object.freeze([
  { id: 0, name: 'Plasterboard on studs', short: 'plasterboard', dry: 11 },
  { id: 1, name: 'Brick or masonry (rendered)', short: 'masonry', dry: 14 },
  { id: 2, name: 'Timber lining boards', short: 'timber', dry: 12 },
]);

function num(v, [lo, hi], label, errors) {
  // Strings are accepted only as plain decimals (what a form field gives).
  const x = typeof v === 'string' && /^\s*-?\d+(\.\d+)?([eE][-+]?\d+)?\s*$/.test(v) ? Number(v) : v;
  if (typeof x !== 'number' || !Number.isFinite(x) || x < lo || x > hi) {
    errors.push(`${label} must be a number from ${lo} to ${hi}.`);
    return null;
  }
  return Math.round(x * 1000) / 1000;
}

function rect(v, w, h, label, errors, minSize) {
  if (v === null || v === undefined || v === false) return null;
  if (typeof v !== 'object' || Array.isArray(v)) { errors.push(`${label} is malformed.`); return null; }
  const x0 = num(v.x0, [0, w ?? 8], `${label} left`, errors);
  const y0 = num(v.y0, [0, h ?? 4], `${label} bottom`, errors);
  const x1 = num(v.x1, [0, w ?? 8], `${label} right`, errors);
  const y1 = num(v.y1, [0, h ?? 4], `${label} top`, errors);
  if ([x0, y0, x1, y1].includes(null)) return null;
  if (minSize > 0 && (x1 - x0 < minSize || y1 - y0 < minSize)) {
    errors.push(`${label} must be at least ${minSize * 100} cm each way, with left < right and bottom < top.`);
    return null;
  }
  return { x0, y0, x1, y1 };
}

/** Returns { ok, errors, scenario } with a clean copy of the scenario. */
export function validateScenario(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, errors: ['Not a Damprint scenario.'], scenario: null };
  const wl = raw.wall && typeof raw.wall === 'object' ? raw.wall : {};
  const width = num(wl.width, LIMITS.width, 'Wall width', errors);
  const height = num(wl.height, LIMITS.height, 'Wall height', errors);
  const material = Number.isInteger(wl.material) && wl.material >= 0 && wl.material < MATERIALS.length ? wl.material : null;
  if (material === null) errors.push('Choose a wall material.');
  const meterSd = num(wl.meterSd ?? 1.2, LIMITS.meterSd, 'Meter noise', errors);
  const window = rect(wl.window, width, height, 'Window', errors, 0.1);
  const pipe = rect(wl.pipe, width, height, 'Pipe', errors, 0);
  const readingsIn = Array.isArray(raw.readings) ? raw.readings : [];
  if (!Array.isArray(raw.readings)) errors.push('Readings must be a list.');
  if (readingsIn.length > LIMITS.readings) errors.push(`At most ${LIMITS.readings} readings (found ${readingsIn.length}).`);
  const readings = [];
  readingsIn.slice(0, LIMITS.readings).forEach((r, i) => {
    if (!r || typeof r !== 'object') { errors.push(`Reading ${i + 1} is malformed.`); return; }
    const before = errors.length;
    const x = num(r.x, [0, width ?? 8], `Reading ${i + 1} across`, errors);
    const y = num(r.y, [0, height ?? 4], `Reading ${i + 1} height`, errors);
    const value = num(r.value, LIMITS.value, `Reading ${i + 1} value`, errors);
    const day = num(r.day ?? 0, LIMITS.day, `Reading ${i + 1} day`, errors);
    if (errors.length > before) return;
    if (window && x > window.x0 && x < window.x1 && y > window.y0 && y < window.y1) {
      errors.push(`Reading ${i + 1} is inside the window.`);
      return;
    }
    readings.push({ x, y, value, day });
  });
  if (readings.length < 3 && readingsIn.length <= LIMITS.readings) errors.push('Add at least 3 readings.');
  const scenario = {
    wall: { width, height, material, meterSd, external: wl.external === true, coldLeft: wl.coldLeft === true, coldRight: wl.coldRight === true, window, pipe },
    readings,
  };
  return { ok: errors.length === 0, errors: errors.slice(0, 12), scenario };
}

/** Parse a scenario from JSON text with a size cap. */
export function parseScenarioJson(text) {
  if (typeof text !== 'string') return { ok: false, errors: ['Nothing to read.'], scenario: null };
  if (new TextEncoder().encode(text).length > LIMITS.jsonBytes) return { ok: false, errors: ['File is larger than 64 KB.'], scenario: null };
  let raw;
  try { raw = JSON.parse(text); } catch { return { ok: false, errors: ['That is not valid JSON.'], scenario: null }; }
  return validateScenario(raw);
}

// Share links carry the scenario in the URL fragment (never sent to a server).
export function toHash(scn) {
  const json = JSON.stringify(scn);
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return 's=' + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromHash(hash) {
  const m = /^#?s=([A-Za-z0-9_-]+)$/.exec(hash ?? '');
  if (!m) return null;
  if (m[1].length > LIMITS.hashBytes) return { ok: false, errors: ['Share link is too long.'], scenario: null };
  try {
    const bin = atob(m[1].replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return parseScenarioJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return { ok: false, errors: ['Share link is damaged.'], scenario: null };
  }
}

// The flat buffers shared with core/src/wasm.zig. If you change one side,
// change the other: tests/unit/engine.test.js checks they agree.

export const LAYOUT_VERSION = 1;
export const MAX_READINGS = 80;
export const MAX_CELLS = 1152;
export const HEADER = 18;
export const TAUS = [1, 2, 3, 5, 7, 10, 14, 21, 30, 45, 60, 90];
export const RISE_HEIGHTS = [0.15, 0.25, 0.4, 0.6, 0.9];
export const COLD_LENGTHS = [0.1, 0.2, 0.35];
export const N_VARIANTS = 6;
export const DIFF_FACTORS = [0.5, 1, 2];
export const DRIFT_FACTORS = [0.5, 2];

export const O = {
  tau: 24,
  variant: 24 + 12,
  rise: 24 + 12 + 6,
  cold: 24 + 12 + 6 + 5,
  resid: 24 + 12 + 6 + 5 + 3,
};
O.leak = O.resid + MAX_READINGS;
O.fit = O.leak + MAX_CELLS;
O.gain = O.fit + MAX_CELLS;
O.mask = O.gain + MAX_CELLS;
O.total = O.mask + MAX_CELLS;

export const SECTION_ORDER = ['tau', 'variant', 'rise', 'cold', 'resid', 'leak', 'fit', 'gain', 'mask', 'total'];

export const MODELS = ['leak', 'rising', 'condensation', 'dry'];

export const ERRORS = {
  '-1': 'The wall must be 0.5–8 m wide and 0.5–4 m high.',
  '-2': 'Unknown wall material.',
  '-3': 'Meter noise must be between 0.3 and 6.',
  '-4': 'A reading is off the wall, inside the window, out of 0–100, or after day 30.',
  '-5': `At most ${MAX_READINGS} readings.`,
  '-6': 'Add at least 3 readings.',
  '-7': 'The window or pipe does not fit on the wall.',
  '-8': 'Malformed input.',
  '-9': 'Synthetic leak settings out of range.',
};

/** Write a validated scenario into the wasm input buffer. */
export function encode(scn, input) {
  input.fill(0);
  const w = scn.wall;
  input[0] = w.width; input[1] = w.height; input[2] = w.material; input[3] = w.meterSd;
  input[4] = w.external ? 1 : 0; input[5] = w.coldLeft ? 1 : 0; input[6] = w.coldRight ? 1 : 0;
  if (w.window) { input[7] = 1; input.set([w.window.x0, w.window.y0, w.window.x1, w.window.y1], 8); }
  if (w.pipe) { input[12] = 1; input.set([w.pipe.x0, w.pipe.y0, w.pipe.x1, w.pipe.y1], 13); }
  input[17] = scn.readings.length;
  scn.readings.forEach((r, k) => input.set([r.x, r.y, r.value, r.day], HEADER + 4 * k));
}

/** Copy the result out of the wasm output buffer into plain arrays. */
export function decode(out, nRead) {
  const nx = out[8];
  const ny = out[9];
  const n = nx * ny;
  const slice = (at, len) => Array.from(out.subarray(at, at + len));
  return {
    modelProb: slice(0, 4),
    modelLogZ: slice(4, 4),
    nx, ny,
    leakRate: out[10],
    dryLevel: out[11],
    bestCell: out[12],
    bestTau: out[13],
    bestVariant: out[14],
    fitP: out[15],
    next: { x: out[16], y: out[17] },
    hole: { x0: out[18], y0: out[19], x1: out[20], y1: out[21] },
    holeMass: out[22],
    hpdArea: out[23],
    tauPost: slice(O.tau, TAUS.length),
    variantPost: slice(O.variant, N_VARIANTS),
    risePost: slice(O.rise, RISE_HEIGHTS.length),
    coldPost: slice(O.cold, COLD_LENGTHS.length),
    residual: slice(O.resid, nRead),
    leakMap: slice(O.leak, n),
    fitField: slice(O.fit, n),
    nextGain: slice(O.gain, n),
    mask: slice(O.mask, n),
  };
}

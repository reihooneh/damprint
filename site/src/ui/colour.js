// Colour ramps used by both the 2-D wall and the 3-D view.

// Belief: limewash -> teal -> ink -> deep violet.
const BELIEF = [[0.93, 0.95, 0.95], [0.55, 0.82, 0.83], [0.16, 0.56, 0.69], [0.14, 0.25, 0.48], [0.17, 0.09, 0.31]];
// Moisture: dry plaster -> damp ochre -> wet umber.
const DAMP = [[0.94, 0.93, 0.9], [0.9, 0.82, 0.62], [0.72, 0.52, 0.24], [0.42, 0.27, 0.14]];

function ramp(stops, t) {
  const x = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const f = x - i;
  return stops[i].map((a, k) => a + (stops[i + 1][k] - a) * f);
}

export const beliefRgb = (t) => ramp(BELIEF, t);
export const dampRgb = (t) => ramp(DAMP, t);

export function hex([r, g, b]) {
  const h = (v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

/** Moisture reading (% WME) to 0..1 for colouring: dry ~ 12, saturated ~ 40. */
export function dampness(v, dry = 12) {
  return Math.min(1, Math.max(0, (v - dry) / 28));
}

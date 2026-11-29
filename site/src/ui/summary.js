// Turn the engine's numbers into plain sentences.

import { TAUS, RISE_HEIGHTS, MODELS, DIFF_FACTORS, DRIFT_FACTORS } from '../engine/layout.js';
import { MATERIALS } from '../engine/scenario.js';
import { pct } from './dom.js';

export const VERDICT = {
  leak: 'Most likely a leak behind the wall',
  rising: 'Most likely rising damp',
  condensation: 'Most likely condensation',
  dry: 'Most likely nothing wrong',
};

/** Smallest and largest start time holding the central 80 %. */
export function startWindow(tauPost) {
  let c = 0;
  let lo = -1;
  let hi = -1;
  let best = 0;
  tauPost.forEach((p, i) => {
    if (p > tauPost[best]) best = i;
    c += p;
    if (lo < 0 && c >= 0.1) lo = i;
    if (hi < 0 && c >= 0.9) hi = i;
  });
  const last = TAUS.length - 1;
  return { lo: TAUS[lo < 0 ? 0 : lo], hi: TAUS[hi < 0 ? last : hi], mode: TAUS[best] };
}

export function bestModel(res) {
  const i = res.modelProb.indexOf(Math.max(...res.modelProb));
  return MODELS[i];
}

export function describe(scn, res) {
  const model = bestModel(res);
  const p = res.modelProb[MODELS.indexOf(model)];
  const mat = MATERIALS[scn.wall.material];
  const out = { model, verdict: VERDICT[model], confidence: pct(p), lines: [], warnings: [] };
  const cm = (v) => Math.round(v * 100);
  if (model === 'leak' || res.modelProb[0] > 0.2) {
    const h = res.hole;
    const sw = startWindow(res.tauPost);
    out.hole = `${cm(h.x1 - h.x0)} × ${cm(h.y1 - h.y0)} cm`;
    out.holeWhere = `${h.x0.toFixed(2)}–${h.x1.toFixed(2)} m across, ${h.y0.toFixed(2)}–${h.y1.toFixed(2)} m up`;
    out.start = sw.lo === sw.hi ? `about ${sw.lo} days` : `${sw.lo}–${sw.hi} days`;
    out.startMode = sw.mode;
    const v = res.bestVariant;
    const spread = DIFF_FACTORS[Math.floor(v / DRIFT_FACTORS.length)];
    out.spread = spread < 1 ? 'slower than typical' : spread > 1 ? 'faster than typical' : 'about typical';
    out.lines.push(`If you open the wall, a ${out.hole} hole at ${out.holeWhere} holds ${pct(res.holeMass)} of the chance of finding the source.`);
    out.lines.push(`Water probably started getting in ${out.start} before the first reading (most likely around ${sw.mode}).`);
    out.lines.push('To tell a live leak from an old one, run the water and re-read the marked spot the next day: a live leak holds or rises.');
  }
  if (model === 'rising') {
    const i = res.risePost.indexOf(Math.max(...res.risePost));
    out.lines.push(`Readings fade with height over about ${cm(RISE_HEIGHTS[i])} cm from the floor and do not change along the wall, which is how rising damp looks.`);
    out.lines.push('Check the damp-proof course, garden beds or paths built up against the outside, and blocked sub-floor vents before opening anything.');
  }
  if (model === 'condensation') {
    out.lines.push('The wettest readings follow the coldest surfaces (the ceiling line, outside corners and the window), which water from a pipe would not do.');
    out.lines.push('More heating, airflow and an extractor fan usually fix this; a wall cavity is unlikely to be the problem.');
  }
  if (model === 'dry') {
    out.lines.push(`These readings are within the normal range for ${mat.name.toLowerCase()} (around ${mat.dry}).`);
  }
  if (res.fitP < 0.01) {
    out.warnings.push('None of the four explanations fits these readings well. Check the meter is set for this material and the readings are typed correctly, or take more readings.');
  }
  if (p < 0.7) out.warnings.push(`Not settled yet (${pct(p)}). One more reading at the marked spot is the quickest way to decide.`);
  return out;
}

export function nextUseful(res) {
  return Math.max(...res.nextGain) > 0.05;
}

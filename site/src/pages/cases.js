import { CASES } from '../data/cases.js';
import { diagnose } from '../engine/client.js';
import { toHash } from '../engine/scenario.js';
import { createWallView } from '../ui/wall-view.js';
import { modelBars } from '../ui/charts.js';
import { describe, bestModel } from '../ui/summary.js';
import { $, el, pct } from '../ui/dom.js';
import { markNav } from '../ui/nav.js';

markNav();

const host = $('#cases');
const NAMES = { leak: 'leak', rising: 'rising damp', condensation: 'condensation', dry: 'nothing wrong' };

async function show(c) {
  const wallHost = el('div');
  const verdict = el('div', {}, el('p', { class: 'status', text: 'working…' }));
  const card = el('article', { class: 'sheet case', 'aria-labelledby': `case-${c.id}` },
    el('p', { class: 'sheet-title', text: `Cause on file: ${NAMES[c.cause]}` }),
    el('h3', { id: `case-${c.id}`, text: c.title }),
    el('p', { text: c.story }),
    el('p', { class: 'truth', text: `What was really there: ${c.truth}` }),
    el('div', { class: 'case-result' }, wallHost, verdict),
    el('p', {}, el('a', { href: `diagnose.html#${toHash(c.scenario)}`, text: 'Open this wall in Diagnose →' })));
  host.append(card);
  const view = createWallView(wallHost, { label: `${c.title}: readings and where the water comes from` });
  view.render(c.scenario, null);
  const r = await diagnose(c.scenario);
  verdict.replaceChildren();
  if (!r.ok) { verdict.append(el('p', { class: 'errors', text: r.errors.join(' ') })); return; }
  view.render(r.scenario, r.result, r.result.modelProb[0] > 0.5 ? 'belief' : 'damp');
  const d = describe(r.scenario, r.result);
  const right = bestModel(r.result) === c.cause;
  const bars = el('div');
  verdict.append(el('p', {}, el('span', { class: `tag ${right ? 'ok' : 'no'}`, text: right ? 'matches the cause' : 'misses the cause' })),
    el('p', { class: 'verdict', text: d.verdict }), bars);
  modelBars(bars, r.result.modelProb);
  if (d.hole && r.result.modelProb[0] > 0.5) verdict.append(el('p', { class: 'small', text: `Open a ${d.hole} hole at ${d.holeWhere} (holds ${pct(r.result.holeMass)}).` }));
}

(async () => { for (const c of CASES) await show(c); })();

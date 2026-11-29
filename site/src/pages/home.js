import { CASES } from '../data/cases.js';
import { diagnose } from '../engine/client.js';
import { createScene } from '../ui/scene3d.js';
import { describe } from '../ui/summary.js';
import { $, pct } from '../ui/dom.js';
import { markNav } from '../ui/nav.js';

markNav();
const scn = CASES.find((c) => c.id === 'shower').scenario;
const scene = createScene($('#hero-scene'), { autoRotate: true, label: 'A bathroom wall opened up, with the belief map floating in front' });
scene.update(scn, null);
diagnose(scn).then((r) => {
  const status = $('#hero-status');
  if (!r.ok) { status.textContent = 'could not run the engine'; return; }
  scene.update(r.scenario, r.result);
  const d = describe(r.scenario, r.result);
  status.textContent = `${d.verdict.toLowerCase()} · ${pct(r.result.modelProb[0])} · ${Math.round(r.ms)} ms`;
});

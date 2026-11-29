// Runs the Zig engine off the main thread so the page never freezes.
import { decode, encode, ERRORS, LAYOUT_VERSION } from './layout.js';
import { validateScenario } from './scenario.js';

let exportsPromise = null;

function engine() {
  if (!exportsPromise) {
    const url = new URL('../damprint.wasm', self.location.href);
    exportsPromise = fetch(url)
      .then((r) => { if (!r.ok) throw new Error('engine download failed'); return r.arrayBuffer(); })
      .then((buf) => WebAssembly.instantiate(buf, {}))
      .then(({ instance }) => {
        const e = instance.exports;
        if (e.layoutVersion() !== LAYOUT_VERSION) throw new Error('engine version mismatch');
        return e;
      });
  }
  return exportsPromise;
}

function views(e) {
  return {
    input: new Float64Array(e.memory.buffer, e.inputPtr(), e.inputLen()),
    output: new Float64Array(e.memory.buffer, e.outputPtr(), e.outputLen()),
  };
}

async function diagnose(raw) {
  const v = validateScenario(raw);
  if (!v.ok) return { ok: false, errors: v.errors };
  const e = await engine();
  const { input, output } = views(e);
  encode(v.scenario, input);
  const t0 = performance.now();
  const rc = e.run();
  if (rc !== 0) return { ok: false, errors: [ERRORS[String(rc)] ?? 'The engine refused this input.'] };
  return { ok: true, result: decode(output, v.scenario.readings.length), ms: performance.now() - t0, scenario: v.scenario };
}

async function synth(raw, leak) {
  const v = validateScenario(raw);
  if (!v.ok) return { ok: false, errors: v.errors };
  const e = await engine();
  const { input } = views(e);
  encode(v.scenario, input);
  const rc = e.synthLeak(leak.x, leak.y, leak.tau, leak.rate, leak.variant, leak.noise, leak.seed >>> 0);
  if (rc !== 0) return { ok: false, errors: [ERRORS[String(rc)] ?? 'Could not make a synthetic wall.'] };
  const readings = v.scenario.readings.map((r, k) => ({ ...r, value: Math.round(input[18 + 4 * k + 2] * 10) / 10 }));
  return { ok: true, scenario: { ...v.scenario, readings } };
}

self.onmessage = async (ev) => {
  const msg = ev.data;
  if (!msg || typeof msg !== 'object' || typeof msg.id !== 'number') return;
  try {
    let reply;
    if (msg.type === 'diagnose') reply = await diagnose(msg.scenario);
    else if (msg.type === 'synth') reply = await synth(msg.scenario, msg.leak ?? {});
    else reply = { ok: false, errors: ['Unknown request.'] };
    self.postMessage({ id: msg.id, ...reply });
  } catch (err) {
    // A trap leaves the engine's memory in an unknown state: start afresh next time.
    exportsPromise = null;
    self.postMessage({ id: msg.id, ok: false, errors: [String(err && err.message ? err.message : err)] });
  }
};

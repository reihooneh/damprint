// Promise wrapper around the engine worker. One worker per page; requests
// are answered in order.

let worker = null;
let nextId = 1;
const pending = new Map();

function get() {
  if (!worker) {
    worker = new Worker(new URL('./worker.js', import.meta.url));
    worker.onmessage = (ev) => {
      const { id, ...rest } = ev.data ?? {};
      const p = pending.get(id);
      if (p) { pending.delete(id); p(rest); }
    };
    worker.onerror = () => {
      for (const p of pending.values()) p({ ok: false, errors: ['The engine stopped unexpectedly.'] });
      pending.clear();
      worker = null;
    };
  }
  return worker;
}

function ask(msg) {
  return new Promise((resolve) => {
    const id = nextId++;
    pending.set(id, resolve);
    get().postMessage({ id, ...msg });
  });
}

export const diagnose = (scenario) => ask({ type: 'diagnose', scenario });
export const synthesise = (scenario, leak) => ask({ type: 'synth', scenario, leak });

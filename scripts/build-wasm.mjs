// Compile the Zig engine to a WebAssembly module with no imports. ReleaseSafe
// keeps Zig's bounds and overflow checks: a bug traps instead of corrupting
// memory, at no measurable cost here (the extra size is zero-fill that
// compresses away).
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';

mkdirSync('site/public', { recursive: true });
const out = 'site/public/damprint.wasm';
const r = spawnSync('node', ['scripts/zig.mjs', 'build-exe', 'core/src/wasm.zig',
  '-target', 'wasm32-freestanding', '-fno-entry', '-rdynamic', '-O', 'ReleaseSafe',
  `-femit-bin=${out}`], { stdio: 'inherit' });
if (r.status !== 0) process.exit(r.status ?? 1);

const mod = new WebAssembly.Module(readFileSync(out));
const imports = WebAssembly.Module.imports(mod);
if (imports.length) {
  console.error('wasm module must not import anything, found:', imports);
  process.exit(1);
}
console.log(`built ${out} (${readFileSync(out).length} bytes, no imports)`);

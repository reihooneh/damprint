// Run the Zig compiler: a `zig` on PATH if there is one, else the pip
// package (`pip install ziglang`), so CI and laptops need no extra setup.
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const onPath = spawnSync('zig', ['version'], { encoding: 'utf8' });
const [cmd, pre] = onPath.status === 0 ? ['zig', []] : ['python3', ['-m', 'ziglang']];
const r = spawnSync(cmd, [...pre, ...args], { stdio: 'inherit' });
process.exit(r.status ?? 1);

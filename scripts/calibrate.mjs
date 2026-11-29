// Calibration study: 100 random synthetic leaks (seeded), each read at 24 spots
// with meter noise. Prints how often the 90% region and the 80% hole hold the
// true leak. Usage: node scripts/calibrate.mjs [seed]
import { readFileSync } from 'node:fs';
import { encode, decode, TAUS } from '../site/src/engine/layout.js';
const { instance } = await WebAssembly.instantiate(readFileSync(new URL('../site/public/damprint.wasm', import.meta.url)));
const e = instance.exports;
const input = new Float64Array(e.memory.buffer, e.inputPtr(), e.inputLen());
const output = new Float64Array(e.memory.buffer, e.outputPtr(), e.outputLen());
let s = Number(process.argv[2] ?? 5); const r = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
const wall = { width: 3, height: 2.4, material: 0, meterSd: 1.2, external: false, coldLeft: false, coldRight: false, window: null, pipe: null };
const readings = []; for (let j = 0; j < 4; j++) for (let i = 0; i < 6; i++) readings.push({ x: 0.2 + i * 0.52, y: 0.2 + j * (2.0 / 3), value: 12, day: 0 });
let ins=0, hole=0; const N=100; const miss=[];
for (let t=0;t<N;t++){ const L={x:0.3+r()*2.4,y:0.3+r()*1.8,tau:TAUS[2+Math.floor(r()*8)],rate:0.6+r()*1.2,variant:Math.floor(r()*6),seed:Math.floor(r()*1e9)};
 encode({wall,readings},input); e.synthLeak(L.x,L.y,L.tau,L.rate,L.variant,1.2,L.seed); e.run(); const res=decode(output,24);
 const i=Math.min(res.nx-1,Math.floor(L.x/(3/res.nx))), j=Math.min(res.ny-1,Math.floor(L.y/(2.4/res.ny))); const u=j*res.nx+i;
 const sorted=[...res.leakMap].sort((a,b)=>b-a); let acc=0,thr=0; for(const v of sorted){acc+=v;thr=v;if(acc>=0.9)break;}
 if(res.leakMap[u]>=thr) ins++; else miss.push([L.x.toFixed(2),L.y.toFixed(2),L.tau,L.variant,res.modelProb[0].toFixed(2), res.hpdArea.toFixed(3)].join(' '));
 const h=res.hole; if(L.x>=h.x0&&L.x<=h.x1&&L.y>=h.y0&&L.y<=h.y1) hole++; }
console.log('90%:',ins,'/',N,' hole:',hole); console.log(miss.join('\n'));

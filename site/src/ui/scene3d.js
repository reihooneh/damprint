// The wall in 3-D, opened up: the lining sheet stained with the fitted damp,
// the studs and pipe behind it, and floating in front a "belief terrain" whose
// height at each point is how likely the water is coming from there.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { beliefRgb, dampRgb, dampness } from './colour.js';
import { el, prefersReducedMotion } from './dom.js';

const INK = 0x14212b;

export function createScene(host, { autoRotate = false, label = '3-D view of the wall' } = {}) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  } catch {
    host.append(el('p', { class: 'scene-fallback', text: 'This browser cannot show the 3-D view (WebGL is off). The flat wall view shows the same result.' }));
    return { update() {}, dispose() {} };
  }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const canvas = renderer.domElement;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', label);
  canvas.classList.add('scene-canvas');
  host.append(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.05, 60);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enablePan = false;
  controls.minPolarAngle = 0.35;
  controls.maxPolarAngle = 1.75;
  controls.autoRotate = autoRotate && !prefersReducedMotion();
  controls.autoRotateSpeed = 0.55;
  controls.minAzimuthAngle = -2.4;
  controls.maxAzimuthAngle = 2.4;
  controls.addEventListener('start', () => { controls.autoRotate = false; });

  scene.add(new THREE.HemisphereLight(0xffffff, 0xb9c4c9, 2.1));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(2, 4, 5);
  scene.add(sun);

  const group = new THREE.Group();
  scene.add(group);
  let ring = null;
  let disposed = false;

  function disposeGroup() {
    group.traverse((o) => {
      o.geometry?.dispose();
      const m = o.material;
      if (m) (Array.isArray(m) ? m : [m]).forEach((x) => { x.map?.dispose(); x.dispose(); });
    });
    group.clear();
  }

  function update(scn, res) {
    disposeGroup();
    const W = scn.wall.width;
    const H = scn.wall.height;
    const ox = -W / 2;
    const oy = -H / 2;
    const P = (x, y, z) => new THREE.Vector3(ox + x, oy + y, z);

    // Studs every 600 mm behind the lining, and the floor plate.
    const timber = new THREE.MeshStandardMaterial({ color: 0xd8b98a, roughness: 0.9 });
    for (let x = 0.0225; x <= W; x += 0.6) {
      const stud = new THREE.Mesh(new THREE.BoxGeometry(0.045, H, 0.09), timber);
      stud.position.copy(P(Math.min(x, W - 0.0225), H / 2, -0.07));
      group.add(stud);
    }
    const plate = new THREE.Mesh(new THREE.BoxGeometry(W, 0.045, 0.09), timber);
    plate.position.copy(P(W / 2, 0.0225, -0.07));
    group.add(plate);

    // Copper pipe, if one was marked.
    const pipe = scn.wall.pipe;
    if (pipe) {
      const a = P(pipe.x0, pipe.y0, -0.03);
      const b = P(pipe.x1, pipe.y1, -0.03);
      const len = a.distanceTo(b);
      if (len > 0.01) {
        const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, len, 16),
          new THREE.MeshStandardMaterial({ color: 0xc27a43, metalness: 0.55, roughness: 0.35 }));
        tube.position.copy(a.clone().add(b).multiplyScalar(0.5));
        tube.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
        group.add(tube);
      }
    }

    // The lining sheet, stained with the best explanation's damp.
    const sheetMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false });
    if (res) {
      const tex = fieldTexture(res.nx, res.ny, res.fitField.map((v) => dampness(v, res.dryLevel + 0.5)), dampRgb, res.mask);
      sheetMat.map = tex;
    } else {
      sheetMat.color = new THREE.Color(0xf1efea);
    }
    const sheet = new THREE.Mesh(new THREE.PlaneGeometry(W, H), sheetMat);
    sheet.position.copy(P(W / 2, H / 2, 0));
    group.add(sheet);
    const outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(W, H)), new THREE.LineBasicMaterial({ color: INK }));
    outline.position.copy(sheet.position);
    group.add(outline);

    const win = scn.wall.window;
    if (win) {
      const glass = new THREE.Mesh(new THREE.PlaneGeometry(win.x1 - win.x0, win.y1 - win.y0),
        new THREE.MeshStandardMaterial({ color: 0xbfdbe6, transparent: true, opacity: 0.7, roughness: 0.1 }));
      glass.position.copy(P((win.x0 + win.x1) / 2, (win.y0 + win.y1) / 2, 0.004));
      group.add(glass);
    }

    // Meter pins.
    const pinGeo = new THREE.CylinderGeometry(0.024, 0.024, 0.08, 14);
    pinGeo.rotateX(Math.PI / 2);
    for (const r of scn.readings) {
      const c = dampRgb(0.25 + 0.75 * dampness(r.value));
      const pin = new THREE.Mesh(pinGeo, new THREE.MeshStandardMaterial({ color: new THREE.Color(c[0], c[1], c[2]), roughness: 0.5, emissive: 0x14212b, emissiveIntensity: 0.15 }));
      pin.position.copy(P(r.x, r.y, 0.035));
      group.add(pin);
    }

    if (res) {
      // The belief terrain, floating in front of the wall.
      const shown = blur(res.leakMap, res.nx, res.ny, 0.16 / (W / res.nx), 0.16 / (H / res.ny));
      const max = Math.max(...shown, 1e-12);
      const lift = res.modelProb[0] > 0.05 ? 0.32 * Math.min(W, H) * Math.min(1, 0.4 + res.modelProb[0]) : 0;
      const terrain = beliefTerrain({ ...res, leakMap: shown }, W, H, max, lift);
      terrain.position.set(ox, oy, 0.14);
      group.add(terrain);

      // Where to open the wall, and where to measure next.
      if (res.modelProb[0] > 0.05) {
        const h = res.hole;
        const pts = [P(h.x0, h.y0, 0.012), P(h.x1, h.y0, 0.012), P(h.x1, h.y1, 0.012), P(h.x0, h.y1, 0.012), P(h.x0, h.y0, 0.012)];
        const loop = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: 0xb23a3a, dashSize: 0.05, gapSize: 0.03 }));
        loop.computeLineDistances();
        group.add(loop);
        if (res.modelProb[0] > 0.5) {
          const cell = res.bestCell;
          const cx = ((cell % res.nx) + 0.5) * (W / res.nx);
          const cy = (Math.floor(cell / res.nx) + 0.5) * (H / res.ny);
          const drip = new THREE.Mesh(new THREE.SphereGeometry(0.03, 20, 12), new THREE.MeshStandardMaterial({ color: 0x2a8fb0, emissive: 0x1d6c86, emissiveIntensity: 0.6 }));
          drip.position.copy(P(cx, cy, -0.03));
          group.add(drip);
        }
      }
      ring = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.008, 10, 40), new THREE.MeshBasicMaterial({ color: 0xb7791f }));
      ring.position.copy(P(res.next.x, res.next.y, 0.02));
      group.add(ring);
    } else {
      ring = null;
    }

    const span = Math.max(W, H * 1.3);
    camera.position.set(span * 0.95, span * 0.42, span * 1.15);
    controls.target.set(0, 0, 0.05);
    controls.minDistance = span * 0.6;
    controls.maxDistance = span * 3;
    controls.update();
    resize();
  }

  function resize() {
    const w = host.clientWidth || 300;
    const h = host.clientHeight || 240;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(host);

  let visible = true;
  const io = new IntersectionObserver((entries) => { visible = entries.some((e) => e.isIntersecting); });
  io.observe(host);
  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => {
    if (disposed || !visible) return;
    const t = clock.getElapsedTime();
    if (ring) ring.scale.setScalar(1 + 0.18 * Math.sin(t * 2.4));
    controls.update();
    renderer.render(scene, camera);
  });

  function dispose() {
    disposed = true;
    renderer.setAnimationLoop(null);
    ro.disconnect();
    io.disconnect();
    disposeGroup();
    controls.dispose();
    renderer.dispose();
  }

  return { update, dispose };
}

function fieldTexture(nx, ny, values, colour, mask) {
  const data = new Uint8Array(nx * ny * 4);
  for (let u = 0; u < nx * ny; u++) {
    const c = mask[u] ? colour(values[u]) : [0.85, 0.9, 0.92];
    data[4 * u] = Math.round(c[0] * 255);
    data[4 * u + 1] = Math.round(c[1] * 255);
    data[4 * u + 2] = Math.round(c[2] * 255);
    data[4 * u + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, nx, ny, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function beliefTerrain(res, W, H, max, lift) {
  const { nx, ny } = res;
  const geo = new THREE.PlaneGeometry(W, H, nx - 1, ny - 1);
  geo.translate(W / 2, H / 2, 0);
  const pos = geo.attributes.position;
  const colours = new Float32Array(pos.count * 4);
  // PlaneGeometry rows run top to bottom; our cells run bottom to top.
  for (let r = 0; r < ny; r++) {
    for (let c = 0; c < nx; c++) {
      const vi = r * nx + c;
      const u = (ny - 1 - r) * nx + c;
      const t = Math.sqrt(res.leakMap[u] / max);
      pos.setZ(vi, lift * t);
      const col = beliefRgb(0.15 + 0.85 * t);
      colours.set([...col, 0.04 + 0.9 * Math.min(1, t * 1.6)], vi * 4);
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colours, 4));
  geo.computeVertexNormals();
  const g = new THREE.Group();
  g.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: 1, roughness: 0.6, side: THREE.DoubleSide, depthWrite: false })));
  g.add(new THREE.LineSegments(new THREE.WireframeGeometry(geo), new THREE.LineBasicMaterial({ color: INK, transparent: true, opacity: 0.07 })));
  return g;
}

// A light Gaussian blur, only for drawing: the exact map is often a sharp
// spike a few cells wide, which reads better in 3-D as a hill.
function blur(map, nx, ny, sx, sy) {
  const pass = (src, n, m, stride, step, sigma) => {
    const r = Math.max(1, Math.ceil(2.5 * sigma));
    const k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-0.5 * ((i - r) / Math.max(0.5, sigma)) ** 2));
    const out = new Float64Array(src.length);
    for (let a = 0; a < m; a++) {
      for (let b = 0; b < n; b++) {
        let acc = 0;
        let wsum = 0;
        for (let d = -r; d <= r; d++) {
          const bb = b + d;
          if (bb < 0 || bb >= n) continue;
          acc += k[d + r] * src[a * stride + bb * step];
          wsum += k[d + r];
        }
        out[a * stride + b * step] = acc / wsum;
      }
    }
    return out;
  };
  const rows = pass(Float64Array.from(map), nx, ny, nx, 1, sx);
  return Array.from(pass(rows, ny, nx, 1, nx, sy));
}

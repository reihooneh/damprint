<h1 align="center">💧 Damprint</h1>

<p align="center"><b>Find the leak before you cut the wall open.</b><br>
Moisture-meter readings in, a diagnosis out: leak, rising damp or condensation, where the water enters, roughly when it started, and the smallest patch of wall worth opening.</p>

<p align="center">
  <a href="https://github.com/reihooneh/damprint/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/reihooneh/damprint/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://reihooneh.github.io/damprint/"><img alt="Live demo" src="https://img.shields.io/badge/live-demo-1f8a9e"></a>
  <img alt="Zig" src="https://img.shields.io/badge/Zig-0.17-F7A41D?logo=zig&logoColor=black">
  <img alt="WebAssembly" src="https://img.shields.io/badge/WebAssembly-no%20imports-654FF0?logo=webassembly&logoColor=white">
  <img alt="three.js" src="https://img.shields.io/badge/three.js-0.170-000000?logo=threedotjs">
  <a href="LICENSE"><img alt="MIT licence" src="https://img.shields.io/badge/licence-MIT-44535e"></a>
</p>

<p align="center"><a href="https://reihooneh.github.io/damprint/"><b>▶ Try it live</b></a> · <a href="HOW-IT-WORKS.md">How it works</a> · <a href="SECURITY.md">Security</a></p>

![Damprint overview: a bathroom wall opened up in 3-D with the belief map floating in front](docs/screenshots/overview.png)

## Why I built this

A damp patch on a wall is a mystery with three usual suspects. A leaking pipe needs a plumber and a hole in the wall. Rising damp needs the damp course fixed outside. Condensation needs heat and airflow, and no hole at all. People guess, cut exploratory holes, patch them, and sometimes cut again. Meanwhile, insurers often care whether the water came in suddenly or crept in slowly.

A moisture meter already gives the clues: a dozen numbers at known spots. What was missing was a way to *reason backwards* from those numbers. I wanted a tool that treats the wall like a detective treats a scene: it lists every suspect, asks how well each one explains the evidence without being tuned to it, and says honestly how sure it is. It also had to run entirely in the browser, because someone's house is their business.

## What it does

- **Tells the causes apart.** It weighs four explanations (a leak, rising damp, condensation, nothing wrong) by Bayesian evidence, so a flexible explanation cannot win just by bending to fit.
- **Finds the source.** A probability map over about a thousand cells, sharpened by any known pipe run.
- **Dates it.** A posterior over twelve start times, from one day to three months before the first visit. Repeat readings on a later day narrow it.
- **Says where to cut.** The smallest rectangle holding 80% of the chance of finding the source, found exactly over every rectangle on the wall.
- **Says where to measure next.** The one spot where the strongest explanations disagree most, relative to the meter's noise.
- **Checks itself.** A goodness-of-fit test warns when none of the explanations fits the readings, and the method page reruns a calibration study in your browser.
- **Looks good doing it.** An exploded 3-D wall (lining, studs, pipe) with the fitted damp on the plasterboard and a floating "belief terrain", plus a flat wall editor where you click to add readings.

| Diagnose | Four worked cases |
|---|---|
| ![The diagnose page: wall setup, readings with the belief map, and the diagnosis](docs/screenshots/diagnose.png) | ![Four walls with known causes and Damprint's verdicts](docs/screenshots/cases.png) |
| **Honesty check, run live** | **On a phone** |
| ![Twelve random synthetic leaks and whether Damprint caught them](docs/screenshots/honesty.png) | <img src="docs/screenshots/phone.png" alt="The diagnose page on a phone" width="260"> |

## How it works

```mermaid
flowchart LR
  subgraph Browser page
    UI["Wall editor<br/>(SVG, click to add readings)"] --> V["Validation<br/>scenario.js"]
    V --> W["Web Worker"]
    W --> R["Diagnosis, charts,<br/>3-D belief terrain (three.js)"]
  end
  subgraph "Zig engine → WebAssembly (no imports)"
    T["transport.zig<br/>spreading + gravity + drying<br/>as a sparse matrix M"] --> A["adjoint.zig<br/>one backwards run per reading<br/>(Mᵀ)ᵐ w → every cell, every start"]
    A --> E["evidence.zig<br/>exact marginal likelihood<br/>b and a ≥ 0 integrated out"]
    E --> I["infer.zig<br/>~80,000 leak hypotheses<br/>+ rising damp, condensation, dry"]
    I --> O["model odds · source map · start time<br/>smallest hole · next reading · fit check"]
  end
  W -- "Float64 input buffer" --> T
  O -- "Float64 output buffer" --> W
```

1. **Forward model.** Water in a lining spreads (capillary diffusion), slides down (gravity drift) and dries into the room, on a grid of up to 1,152 cells with no flow through the edges. The explicit step is a sparse matrix whose entries are all non-negative, so moisture never goes negative and water is conserved exactly when nothing dries.
2. **Adjoint.** A reading is `wᵀC`. Running the *transposed* step backwards from the meter's position gives, in one pass, how a unit leak in every cell, switched on at every candidate time, would show up at that meter. Tests check it against forward runs to 10 significant figures.
3. **Evidence.** Every explanation predicts `reading = b + a·s`. The dry level *b* (Gaussian prior per material) and strength *a* ≥ 0 (half-normal) are integrated out in closed form, including the truncation. Tests check the formula against brute-force 2-D integration.
4. **Decisions.** Posterior odds per cause, the leak map and start-time marginals, an exact smallest-hole search over all rectangles, and a next-reading score from the disagreement of the strongest explanations.

The full walkthrough, trade-offs and interview questions are in **[HOW-IT-WORKS.md](HOW-IT-WORKS.md)**.

### Is it honest?

`npm run calibrate` makes 100 random synthetic leaks (seeded) with the engine's own generator and reads each wall at 24 spots with meter noise:

| Claim | Held the true leak |
|---|---|
| 90% region | 96 / 100 |
| 80% "open here" hole | 90 / 100 |

It is slightly conservative, which is the right way round for a tool that tells you where to cut. The same check runs live on the [method page](https://reihooneh.github.io/damprint/method.html#honesty).

## Stack

| Part | Choice |
|---|---|
| Engine | **Zig 0.17**, compiled to `wasm32-freestanding` with safety checks on (`ReleaseSafe`), no imports, no allocator: fixed buffers sized for the largest valid input |
| Page | Plain ES modules bundled by esbuild, a Web Worker for the engine, SVG for the wall and charts |
| 3-D | **three.js 0.170**, self-hosted |
| Fonts | Red Hat Display, Red Hat Text, IBM Plex Mono, self-hosted from `@fontsource` |
| Tests | `zig test` (engine), `node:test` (validation, layout, fuzzing), Playwright 1.63 (browser at 390, 820 and 1440 px) |
| CI/CD | GitHub Actions: all tests, then deploy to GitHub Pages |

## Run it

```bash
pip install ziglang==0.17.1     # or have zig 0.17 on your PATH
npm ci
npm run build                   # wasm engine + site into dist/
npm run serve                   # http://127.0.0.1:4173
```

## Tests

```bash
npm run test:core   # 15 Zig tests: conservation, adjoint = forward, exact evidence, exact hole,
                    # leak/rising/condensation/dry told apart, 90% coverage, max input
npm run test:unit   # validation, share links, JS/Zig buffer layout, wasm error codes, fuzzing
npx playwright install chromium
npm run test:e2e    # each page at 390/820/1440 px: no overlapping text or controls, no sideways
                    # scroll, SVG text inside its chart, no console errors, no external requests,
                    # strict CSP; plus clicking, hostile JSON, share links and the live calibration
npm test            # everything
```

## Security

Everything runs in the browser; nothing is uploaded. Every input (form, pasted JSON, share link) is validated and bounded in JavaScript **and again** in Zig, text is only ever inserted with `textContent`, and the page ships a strict Content Security Policy with no inline code, no external hosts and no trackers. The engine was fuzzed with hostile buffers and timed on the largest valid input. See **[SECURITY.md](SECURITY.md)** for the threat model and how to report a problem.

## Roadmap

- Two simultaneous leaks, and leaks that only run when a fixture is used (an on/off schedule in the forward model).
- Calibrated spreading rates for more linings from measured drying curves.
- Import readings straight from Bluetooth moisture meters.
- A thermal-camera photo as an extra, lower-weight layer of evidence.
- An exportable one-page report for plumbers and insurers.

## Licence

[MIT](LICENSE) © Reihaneh Rahmati. Damprint is a guide to where to look, not a building inspection or a substitute for a licensed plumber.

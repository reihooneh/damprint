# How Damprint works

A walkthrough for anyone reading the code, including future me before an interview. Start with **§3 Key concepts**, then the file tour.

## 1. The problem in one paragraph

You have a damp wall and a moisture meter. You take a dozen readings at known spots, perhaps again a few days later. Which hidden cause produced them, a leak, rising damp, condensation or nothing at all? If it is a leak, where is it, and when did it start? That is an **inverse problem**: we can easily simulate readings *from* a cause, and we want to go the other way. Damprint answers with probabilities over every cause it considers, rather than one best guess.

## 2. Architecture

```
site/ (browser)                              core/ (Zig → wasm32, no imports)
──────────────────────────────────           ───────────────────────────────────────
pages/*.html   ─┐                            wall.zig       grid, materials, interpolation
partials/       ├─ build-site.mjs → dist/    transport.zig  sparse explicit step M, forward run
src/pages/*.js ─┘                            adjoint.zig    backwards runs with Mᵀ
src/engine/scenario.js  validate input       evidence.zig   closed-form marginal likelihood
src/engine/layout.js    buffer layout  ◄──►  wasm.zig       flat input/output buffers, error codes
src/engine/worker.js    runs the wasm        infer.zig      all hypotheses, posteriors, decisions
src/ui/wall-view.js     SVG wall             synth.zig      synthetic walls with known answers
src/ui/scene3d.js       three.js view        tests.zig      15 engine tests
src/ui/summary.js       numbers → sentences
```

The page validates the scenario, writes it into a `Float64Array` that lives in the wasm module's memory, calls `run()`, and reads a second `Float64Array` back. There is no JSON across the boundary and no allocator in the engine: every buffer is sized for the largest valid input (80 readings, 1,152 cells).

### File tour

| File | What to look at |
|---|---|
| `core/src/wall.zig` | `makeGrid` picks ~1,000 square-ish cells and never exceeds the buffer; `stencil` gives bilinear weights so a reading can sit anywhere. Materials are *lumped* effective rates, plus `variant()` which tries each at 3 spreading × 2 drift speeds. |
| `core/src/transport.zig` | `build` writes the explicit update as a CSR sparse matrix. Read the comments on the drift terms: water leaving a cell downwards appears in the cell below, and nothing leaves through the floor. `stableStep` keeps every entry ≥ 0. |
| `core/src/adjoint.zig` | Thirty lines that carry the whole performance story. One loop of `applyTranspose` records cumulative sensitivities at the twelve lags. |
| `core/src/evidence.zig` | `withShape` is the Gaussian integral over (b, a) with the a ≥ 0 truncation; `logPhi` and `millsRatio` keep it stable in the tails. |
| `core/src/infer.zig` | `run` is the story in order: leak hypotheses, rising damp, condensation, dry, model odds, best-fit field, fit check, next reading, smallest hole, 90% area. |
| `core/src/tests.zig` | The tests double as a specification. |
| `site/src/engine/scenario.js` | The single gate for anything a person can send in: form, pasted JSON, share link. |
| `site/src/ui/scene3d.js` | The exploded wall and the belief terrain (blurred only for display). |
| `tests/e2e/layout.js` | The in-page checks for overlapping text and SVG labels outside their charts. |

## 3. Key concepts, explained simply

### The forward model
Think of the wall as a sheet of graph paper. Each square holds some water. Every small time step, each square shares a little with its neighbours (spreading, `D`), passes a little to the square below (gravity, `v`), and loses a little to the room (drying, `λ`). That is the equation

```
dC/dt = D ∇²C + v ∂C/∂y − λC + leak
```

done one square at a time. Writing the step as `C_next = M · C + dt · leak` with a matrix `M` makes two things easy to test: the columns of `M` sum to one when nothing dries (water is neither created nor lost), and all entries are non-negative (moisture can't go below zero).

### The adjoint trick: run it backwards
To score a leak hypothesis we need the readings it would produce. There are ~1,000 cells × 12 start times × 6 material speeds ≈ 72,000 hypotheses. Simulating each forwards would take minutes. But a reading is just a weighted sum of squares, `r = wᵀC`, and the model is linear. So the effect of a leak in cell *j* on reading *r* is the *j*-th entry of

```
dt/area · (w + Mᵀw + (Mᵀ)²w + … )
```

One backwards run from each meter's position (multiply by `Mᵀ` repeatedly) gives the effect of *every* cell's leak, for *every* start time, at once. With 24 readings that is 24 runs instead of 72,000. Because `Mᵀ` is the exact transpose of the forward step (not a separately derived backwards equation), the answers agree with forward runs to rounding error, and a test checks it.

### Evidence, and Occam's razor for free
Each explanation predicts `reading = b + a·s`, where `s` is its shape (the leak's sensitivities, `exp(−height/h)` for rising damp, a coldness map for condensation), `b` is the wall's dry level and `a ≥ 0` is how strong the problem is. We don't know `b` or `a`, so instead of fitting them we **average over them** under sensible priors:

```
evidence = ∫∫ p(readings | b, a) p(b) p(a) db da
```

For Gaussian noise this integral has a closed form (a 2×2 Gaussian integral plus a normal-CDF term for `a ≥ 0`). An explanation that could fit anything spreads its prior over many possible readings, so it gives less probability to the ones you actually got. That is why a leak, which is really 72,000 explanations averaged together, does not automatically beat rising damp.

### Posterior odds
`P(cause | readings) ∝ P(cause) × evidence(cause)`. Priors are modest and sensible: rising damp is unlikely on a plasterboard wall, condensation unlikely without a cold surface.

### Where to measure next
Take the strongest explanations, predict the whole wall under each, and at every spot compute how much they disagree compared with the meter's noise: `½·log(1 + spread²/σ²)`. That is the leading term of the expected information from one more reading there. High disagreement means one reading will separate them.

### The smallest hole
For every pair of rows, slide a window across the columns with a 2-D prefix sum. Because the mass inside only grows as the window widens, the narrowest window holding 80% can be found with two pointers. The search is exhaustive over all rectangles, and the test compares it to plain brute force.

### Measurement noise
Each reading's noise is the meter's repeatability plus 8% of how far it is above dry. Wet readings vary more, and this keeps one very wet reading from dominating.

## 4. Trade-offs I made

| Decision | Why | Cost |
|---|---|---|
| Lumped linear transport | Linear means the adjoint trick and exact evidence both work | Real capillary flow is nonlinear; wet plasterboard spreads faster than damp |
| Grid of discrete hypotheses instead of MCMC | Exact, deterministic, no convergence to diagnose, easy to test | Resolution limited to the grid and 12 start times |
| Explicit time stepping | Simple, exactly transposable, guaranteed non-negative | Many small steps on fine grids; ~0.4 s per diagnosis in wasm |
| Steady leak | Two unknowns (`b`, `a`) per hypothesis keep the evidence closed-form | Intermittent leaks fit less well (the fit check flags it) |
| No allocator in the engine | Bounds are obvious; no out-of-memory paths | Fixed maximum sizes (80 readings, 1,152 cells) |
| `ReleaseSafe` wasm | Bounds and overflow checks stay on; a bug traps instead of corrupting memory | A larger file that compresses to almost nothing |
| Information-gain proxy for next reading | Cheap and intuitive | Not the full mixture entropy |

## 5. Interview questions I should be ready for

**Q1. Why not just fit the leak position with least squares?**
Least squares gives one answer and no honest uncertainty, and it can't compare a leak with rising damp fairly: the more flexible model always fits better. Integrating out the nuisance parameters gives the evidence, which automatically penalises flexibility, and the posterior gives a region with a calibrated probability.

**Q2. What exactly is the adjoint here, and why is it exact?**
The forward step is `C ← M C + dt·s`. A reading after `L` steps of a leak is `wᵀ Σ Mᵐ s · dt/area`, which equals `(Σ (Mᵀ)ᵐ w)ᵀ s · dt/area`. Computing `(Mᵀ)ᵐ w` once gives the sensitivity to every source `s`. It's exact because I apply the transpose of the very matrix used forwards (a *discrete* adjoint), rather than discretising a continuous adjoint equation separately.

**Q3. How do you know the probabilities mean anything?**
Calibration. I generate leaks with known positions, run the inference, and count how often the 90% region contains the truth: 96 of 100 (`npm run calibrate`), 80% hole 90 of 100. It is slightly conservative. A Zig test fails if coverage drops below ~77% on 30 trials.

**Q4. What is the complexity, and what would you do for a much bigger wall?**
Per material variant: one backwards run per reading, `O(readings × steps × cells)`, then `O(cells × starts × readings)` for the evidences. For bigger walls I'd switch to an implicit step (larger `dt`), coarsen the grid adaptively around high-probability areas, or replace the hypothesis grid with a sampler seeded from the coarse posterior.

**Q5. How do you keep hostile input from hurting the page or the engine?**
One validation gate in JS (finite numbers, ranges, caps on readings, JSON size and share-link length, unknown keys dropped), and the engine checks everything again because it can't trust its caller. Output only goes through `textContent`. Strict CSP with no inline code. The engine is fuzzed with random raw buffers, and Zig's safety checks stay on in the shipped build.

## 6. Three extension ideas

1. **Intermittent leaks.** Make the source a known on/off schedule (for example only during showers). The model stays linear, so the adjoint still works: weight each lag by whether the tap was running.
2. **Learn the materials.** Add a calibration mode: wet a known spot, take readings over a week, and fit `D`, `v`, `λ` by the same evidence machinery, replacing the lumped presets.
3. **Thermal photos as evidence.** A thermal image is a noisy, cheap measurement everywhere at once. Add it as a second likelihood term with a much larger noise, so it sharpens the map without overriding the meter.

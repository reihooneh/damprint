# Security

Damprint is a static site. All computation happens in your browser: readings are never uploaded, there is no server-side code, no account, no analytics and no third-party requests.

## Threat model

| Threat | Where it could come in | Mitigation | Tested by |
|---|---|---|---|
| Script injection (XSS) | Pasted JSON, share links, form fields | All text is inserted with `textContent`/`createTextNode`; unknown keys are dropped; only plain numbers are accepted | `hostile JSON is shown as text…` (e2e), `unknown fields are dropped` (unit) |
| Inline code or third-party scripts | The HTML itself | CSP `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'`; no inline scripts, styles or handlers | e2e checks the CSP and the served HTML on every page |
| Data leaving the browser | Share links, network | Share links keep the scenario in the URL fragment, which browsers never send to the server; `no-referrer`; fonts and three.js are self-hosted | e2e fails on any request not to the local server |
| Prototype pollution | Pasted JSON | `JSON.parse` output is copied field by field into fresh objects | unit test with `__proto__` and `constructor` keys |
| Denial of service (huge input) | JSON, share links | 64 KB JSON cap, 12 KB share-link cap, 80 readings, at most 12 error messages, wall ≤ 8 × 4 m, grid ≤ 1,152 cells; the engine runs in a worker so the page never freezes | unit tests for each cap; largest valid input timed (≈ 2 s) |
| Malformed numbers reaching the engine | Anything that bypasses the page | The Zig engine re-checks every field (NaN, ±∞, ranges, integer counts, flags) and returns an error code; no allocator, fixed buffers; built with `ReleaseSafe` so any bug traps instead of corrupting memory | engine error-code test, 300-case raw-buffer fuzz, Zig `configure rejects bad input` |
| Engine left in a bad state | A trap inside wasm | The worker discards the instance after any error and loads a fresh one | code review (`worker.js`) |
| Supply chain | npm packages | Exact versions and a lockfile; only `three` and font packages ship to the browser; `npm audit` in CI | CI |
| Misleading output | The model itself | Calibration study, a fit check that warns when nothing fits, a visible "guide, not a building report" notice | `90 % region is honest` (Zig), `npm run calibrate` |

## Security review notes

Before publishing I tried: NaN/∞/−0/1e308 and non-integer counts in every engine field; 81 readings; readings inside the window; a window smaller than 10 cm; 5,000-element junk arrays; 5,000-deep nested JSON; a 64 KB + 1 byte file; tampered and over-long share links; HTML and SVG payloads in every string field; and the largest valid wall (8 × 4 m, 80 readings on day 30). Fixes that came out of it: string numbers are now accepted only as plain decimals (`"0x10"` used to pass as 16), the engine is built with safety checks on, and the worker reloads the engine after any trap.

## Reporting a problem

Please open a private report through GitHub's **Security → Report a vulnerability** on this repository, or email **reihaneh26686@gmail.com** with "Damprint security" in the subject. Include steps to reproduce and the browser you used. I aim to reply within a week. Please don't open a public issue for anything exploitable.

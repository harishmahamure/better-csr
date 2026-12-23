# Better CSR v2 readiness

**GO** as of 2026-12-23. Target release version is **2.0.0** (`npm run release:major`), accounting for stricter explicit-build rejections, HTML rewriting checks and locale invalidation relative to the published `1.0.0` package. All local and Ubuntu 24.04 CI gates are green.

## Reproduction

Use Node 26, Vite 8.4.0 and Playwright 1.66.0. Install from each lockfile with `npm ci` inside the root, react-example, react18-example, clients and rendering directories. Run `npm run browser:install` then `npm run verify:release` and `npm run benchmark:constrained`. The manual release-verification workflow installs browser system dependencies on Ubuntu 24.04. Keep the artifacts from each run.

Local results on macOS 14.8.4 arm64, Node 26.13.0 include formatting, lint, type checking, 87 unit/integration tests, rendering, adapter parity, five React compiler tests, React build, admission audit, offline consumer package verification (`37,931` bytes) and `npm run release:major -- --dry-run`. Chromium (160.0.8195.19) and Firefox (162.0) each passed all **84** E2E tests.

Local macOS 14 WebKit fails before test execution with `Protocol error (Page.overrideSetting): Unknown setting: PushAPIEnabled` because `playwright@1.66.0` sends `PushAPIEnabled` while its `browsers.json` pins `mac14-arm64` to frozen WebKit `2251`. Ubuntu 24.04 CI installs WebKit `2405` and verified Chromium, Firefox and WebKit together on commit `d2311d2`:

- `Package and browser checks` (`preview.yml`, run `51262735113`): `package`, `browser (chromium)`, `browser (firefox)` and `browser (webkit)` all passed (84/84 E2E + benchmark on every engine).
- `Release verification` (`release-verification.yml`, run `51262839356`, `50m11s`): 5 fresh lockfile installs, `npm run verify:release` (all automated gates, reproducible `test:package`, build/scale benchmarks, 84/84 E2E and full 30-trial benchmark matrices across Chromium, Firefox and WebKit) and `npm run benchmark:constrained` all passed.

## Engineering review and P0 evidence

All rows use the local environment above unless noted. Reproduce each row by running the referenced test. I11–I17 remain experimental.

| Cases           | Reproduction and expected behavior                                                                  | Observed result and disposition                                                                                                                                      |
| --------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E09 E11 E12     | test/preview and test/response, gate by permission or locale, revoke before claim                   | No launch under guards. Disable event and language changes invalidate claims. Passed with explicit app notification.                                                 |
| B05 B09 B11 B12 | clients/react.test.js, wrap App in Suspense, boundary, lazy or nested providers                     | Both matching React/DOM pairs 18.3.1 and 19.3.0 omitted the launcher as required. Unsupported shapes.                                                                |
| B06 B07 B08     | e2e/react-parity.spec.js, production StrictMode and concurrent startTransition interruption         | Passed on Chromium and Firefox for React 19.3.0 and 18.3.1. StrictMode adopted once; concurrent transition trees stayed native with identical effect/call parity.    |
| B14 B15         | e2e/react-parity.spec.js, real Vite HMR edit and live hydrateRoot with mismatched server markup     | Passed on Chromium and Firefox. HMR updated mounted app with identical initial call parity; hydrateRoot stayed native and recovered identically on both React pairs. |
| C01 C05 C08 C10 | e2e/network-resilience.spec.js, chunked stream, CDP throttling, mid-stream abort, test/response     | Passed on Chromium and Firefox. Single handoff maintained, native error and button recovery verified under mid-stream abort and throttled delivery.                  |
| C15             | e2e/recovery.spec.js, reject cross-origin redirect before following it                              | Destination untouched. Cross-origin Fetch excluded by same-origin path grammar.                                                                                      |
| C18 C19         | e2e/network-resilience.spec.js and lifecycle.spec.js, fresh tabs, contexts, 127.0.0.1 vs localhost  | Passed on Chromium and Firefox. Separate top-level sites issued independent requests; same-site tab reused HTTP cache identically in off and explicit modes.         |
| F02 F08 F10 F11 | test/response, read 4 MiB JSON twice and cancel or interrupt binary stream                          | Original response delivered, second read rejected, reader cancellation forwarded. SSE and indefinite streams excluded due to unbounded buffering.                    |
| G06 G07 G10     | e2e/network-resilience.spec.js, cache-bypass reload (CDP ignoreCache on Chromium), target=\_blank   | Passed on Chromium and Firefox. Fresh ownership established on reload, duplicate tab owned an independent lifecycle with zero leftover `__better_csr_*` globals.     |
| G13 G15 G16 J13 | test/response and preview, pagehide, throw at startup, replace registry owner or omit entry         | Abort and timer cleanup passed, replacement preserved. OS termination and arbitrary extensions outside application control.                                          |
| H06 H07 H08 H09 | tools/scale constructs 10, 100, 1000 and 10000 rules 30 times each                                  | All accepted. Configuration timings and heap deltas in artifacts/routes.json.                                                                                        |
| H10 H11 H12     | tools/scale builds 100 HTML documents, 1 MiB HTML and 1000 leaf modules                             | All 100 launchers and manifest entries present. Smoke build completed in 252.9 ms (artifacts/scale-build.json).                                                      |
| H13 H14 H15     | e2e/stress.spec.js, 50 sequential navigations and 30 React sharing mount/unmount cycles             | Passed on Chromium and Firefox. Zero errors, rejections or surviving globals; Chromium heap delta stayed under 50 MiB.                                               |
| H16 H17 H18     | tools/constrained-benchmark.js, Slow 4G + 4x CPU throttle over local HTTP server (30 paired trials) | Passed all budgets. P75 readyMs 577.7 → 412.9 ms (-28.5%), LCP 216 → 220 ms (+4 ms), CLS 0, 0 long tasks, 1 request, heap 10 MB → 10 MB.                             |
| J02 J17         | test/preview optional calls and clients/react unknown DOM 20 manifest                               | No speculative dispatch. Strict unsupported Fetch build rejected.                                                                                                    |

High severity compiler finding resolved for tested transforms. A later HTML rewrite could alter an approved endpoint without removing its key. test/pages now verifies removal or strict failure. High severity privacy and runtime review added locale checks, revocation and listener expiry tests. Developer guidance covers rollback, static delivery, CSP and experimental APIs. Review deployment rewrites after the final plugin hook separately.

## Controlled local measurements

All benchmarks below were executed sequentially with zero overlapping jobs on macOS 14.8.4 arm64, Node 26.13.0. Every release budget gate from `tools/verify.js` passed (`FAILURES: []`).

### Build and admission

- **Admission audit:** 1,442 gzip bytes for one request (`example`) and 1,836 bytes for eight of 100 candidates. Limit is one by default and eight maximum; expiry is ten seconds.
- **Build benchmark (30 paired seeded in-memory builds):** `example` median `off → explicit` `8.62 → 9.44 ms` (`+0.82 ms`); `services` `8.32 → 9.43 ms` (`+1.11 ms`). Both fit `max(100 ms, 10%)`.
- **Scale benchmark:** 100 HTML documents built in `252.9 ms` (`artifacts/scale-build.json`, RSS `250.2 MB`).

### Constrained Chromium (Slow 4G + 4x CPU, 30 paired trials)

`TRIALS=30 npm run benchmark:constrained` over local `node:http` with 200 ms entry delay, 150 ms API delay, 150 ms network latency, 1.6 Mbps down / 750 kbps up, and 4x CPU throttling (`artifacts/benchmark-constrained.json`):

- **Visible readiness (`readyMs`):** `off` P50/P75 `562.1 / 577.7 ms` vs `explicit` `411.2 / 412.9 ms` (**-164.8 ms / -28.53%**, 95% CI `[26.62%, 28.78%]`).
- **Discovery (`dispatchMs` P75):** `387.6 → 185.0 ms` (`-202.6 ms`).
- **Response end (`responseEndMs` P75):** `547.2 → 339.7 ms` (`-207.5 ms`).
- **FCP / LCP (P75):** `216 → 220 ms` (`+4 ms`, budget `≤ max(50 ms, 5%)`).
- **CLS / Long tasks / Calls / Heap:** `0 / 0 / 1 / 10 MB` (both modes; transfer `2,244 → 6,282 B`).

### Representative Chromium (100 paired trials, P95)

`ENGINE=chromium TRIALS=100 REPRESENTATIVE=1 npm run benchmark` (`example`, 350 ms API latency, 200 ms entry delay, `artifacts/benchmark-chromium-representative.json`):

- **Visible readiness (`readyMs`):** `off` P50/P75/P95 `599.2 / 600.2 / 601.5 ms` (var `63.70`) vs `explicit` `384.3 / 385.7 / 392.9 ms` (var `12.37`).
- **Improvement vs `off`:** **-214.5 ms (-35.74%)**, 95% paired CI `[35.66%, 35.88%]`.
- **vs `inline`:** `+0.9 ms` (`-0.23%`, 95% CI `[-0.36%, +0.03%]`).
- **Discovery (`dispatchMs` P75):** `212.7 → 7.1 ms`. **LCP P75:** `16 → 20 ms`. **CLS:** `0`. **Calls:** `1`. **Long tasks:** `0`.

### Full matrices (30 paired trials each, 7 randomized variants)

**Chromium 160.0.8195.19** (`artifacts/benchmark-chromium.json`, 1,260 samples):

| Fixture  | Delay | Skip  | Ready P75 (off / explicit) | Reduction | Dispatch P75 (off / explicit) | LCP P75 | CLS | Calls | Long tasks |
| -------- | ----- | ----- | -------------------------- | --------- | ----------------------------- | ------- | --- | ----- | ---------- |
| example  | 10    | false | 252.1 / 249.4 ms           | +1.07%    | 213.0 / 6.7 ms                | 16 / 16 | 0   | 1     | 0          |
| example  | 350   | false | 600.0 / 385.7 ms           | +35.72%   | 212.7 / 7.0 ms                | 16 / 20 | 0   | 1     | 0          |
| example  | 350   | true  | 599.8 / 600.0 ms           | -0.03%    | 212.7 / 212.5 ms              | 16 / 16 | 0   | 1     | 0          |
| services | 10    | false | 251.1 / 242.2 ms           | +3.54%    | 212.8 / 14.3 ms               | 16 / 16 | 0   | 1     | 0          |
| services | 350   | false | 599.7 / 400.3 ms           | +33.25%   | 212.6 / 15.6 ms               | 16 / 20 | 0   | 1     | 0          |
| services | 350   | true  | 599.7 / 599.7 ms           | 0.00%     | 212.6 / 212.7 ms              | 16 / 16 | 0   | 1     | 0          |

**Firefox 162.0** (`artifacts/benchmark-firefox.json`, 1,260 samples):

| Fixture  | Delay | Skip  | Ready P75 (off / explicit) | Reduction | Dispatch P75 (off / explicit) | LCP P75 | Calls | Long tasks |
| -------- | ----- | ----- | -------------------------- | --------- | ----------------------------- | ------- | ----- | ---------- |
| example  | 10    | false | 263.0 / 259.0 ms           | +1.52%    | 224.0 / 11.0 ms               | 28 / 34 | 1     | 0          |
| example  | 350   | false | 609.0 / 398.0 ms           | +34.65%   | 221.0 / 11.0 ms               | 29 / 31 | 1     | 0          |
| example  | 350   | true  | 609.0 / 609.0 ms           | 0.00%     | 221.0 / 222.0 ms              | 30 / 29 | 1     | 0          |
| services | 10    | false | 260.0 / 258.0 ms           | +0.77%    | 221.0 / 24.0 ms               | 31 / 31 | 1     | 0          |
| services | 350   | false | 607.0 / 411.0 ms           | +32.29%   | 221.0 / 25.0 ms               | 30 / 31 | 1     | 0          |
| services | 350   | true  | 610.0 / 610.0 ms           | 0.00%     | 222.0 / 224.0 ms              | 29 / 30 | 1     | 0          |

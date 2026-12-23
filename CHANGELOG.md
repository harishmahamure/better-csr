# Changelog

## 2.0.0 - 2026-12-23

### Fixed

- Skip early requests when a Fetch hint competes for the document or a later HTML transform adds scripts or hides the owning module.

- Preserve pending and settled handoffs across connectivity changes. Recheck admission after decoder loading and revoke unused handoffs on freeze or observed route departure.

### Added

- A two-root React example covering shared reads, unmount cancellation and remounts.

- An optional requests export with shared in-flight parsed results, independent consumer cancellation, dependency ordering and bounded concurrency.
- Numeric public route templates with exact endpoint approval and a demonstration under dynamic/.
- TanStack Query prefetchQuery, ensureQueryData, cache reads, primitive tuple keys and reviewed static options.
- Literal Axios response types and restricted Accept headers on reviewed clients.

- Optional parallel starts for consecutive direct public reads. The default remains one early request.
- Explicit HTML page policies, per-page limits and a sorted build manifest callback.
- Common JS, JSX, TS and TSX entry names, nested entries, reviewed literal options and endpoint templates, and a bounded local service import chain.
- Production React effect fixtures with matching React and React DOM 18.3.1 or 19.3.0, including a single StrictMode wrapper.
- Source maps for the tested Vite 8.4.0 build, CSP hash and blocked-bootstrap tests, and an admission audit up to 100 declarations.

### Compatibility (Breaking for 2.0.0)

- Strict explicit builds now reject missing approved entries, missing output bootstraps and missing module owners. Verify document and plugin order before upgrading.
- Use either approve or pages. Keep one entry and one pathname or numeric pattern per approved HTML document. The optional rendering helper remains scoped to index.html.
- The React adapter skips development builds. React development replay, additional mounts and native retries remain under application control.
- Prepared for `2.0.0` via `npm run release:major` (since `1.0.0` is already published on npm and strict explicit-build rejections are breaking).

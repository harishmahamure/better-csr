# Contributing

Use Node 26 and the npm locks. Run the following from the checkout.

```sh
npm ci
npm ci --prefix clients
npm ci --prefix rendering
npm ci --prefix react-example
npm ci --prefix react18-example
npm run browser:install
npm run check
npm run test:all
npm run build
npm run build:react
npm run docs:build
```

Use `ENGINE=chromium npm run test:browser` for a focused browser run. Keep the Firefox and WebKit checks in CI. For a new entry grammar, include at least one native control, one supported request, one rejected expression and a browser network-count assertion. Confirm that an approved endpoint is safe without cookies or runtime identity. Use fixture data throughout.

Run `npm run audit` to compare build bytes and verify admission counts. Run `npm run benchmark:build` for warm build samples and `TRIALS=5 ENGINE=chromium npm run benchmark` for a local smoke comparison. Browser measurements use intercepted APIs with synthetic latency. Report all controls and regressions. Keep fixture dependencies out of the distributed runtime.

The package test stages an allowlisted tarball and installs it in an isolated consumer. Release and deployment commands can have external effects. They are outside the normal verification workflow.

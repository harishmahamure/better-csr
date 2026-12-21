# React user directory

This example loads ten public profiles and displays their names, cities and
email links. The custom People screen in `index.html` appears while Better CSR
starts the request before React mounts. The same component runs in both builds.

The `critical: true` flag in `main.js` selects the public users request. The Vite config approves the page and enables strict checks. To compare against ordinary React loading, use `npm run baseline`.

## Run locally

Use Node 26. In this directory, install dependencies with `npm install`.

| Command            | Data                 | Startup    |
| ------------------ | -------------------- | ---------- |
| `npm run live`     | Live DummyJSON users | Better CSR |
| `npm run baseline` | Live DummyJSON users | React only |
| `npm start`        | Bundled sample data  | Better CSR |

Open the URL printed by Vite. Stop one preview before starting the next.
In DevTools, disable the cache, reload and filter Network by `users.json`.
Both versions request it once. The enabled version starts it during HTML
parsing. The baseline starts it in the React effect. The welcome screen
disappears once the user list or an error has reached the DOM.

## Serving the example

The preview middleware in [users.js](users.js) reads a fixed public endpoint
and returns only the four fields the UI needs. It forwards no browser headers.
Live mode requires internet access. The preview adds no artificial API delay.

For a static deployment run `npm run build` and serve `dist/` at the origin
root. The bundled [users.json](public/api/users.json) works on static hosting.
For live data in production, serve your own same-origin public GET at
`/api/users.json`. Vite preview middleware is local to the demo.

The response is an array of objects like this one.

```json
[{ "id": 1, "name": "Emily Johnson", "city": "Phoenix", "email": "user1@example.com" }]
```

Keep private and authenticated requests inside the application. Review the
approved endpoint in [vite.config.js](vite.config.js) if [main.js](main.js) changes.

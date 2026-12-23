# Reporting a vulnerability

For an issue involving unintended requests, a privacy boundary, a package artifact or script injection, contact the maintainer privately through the repository's Security tab if private reporting is available. Otherwise use a private contact listed on the maintainer's GitHub profile. If neither channel is available, open an issue asking for a private contact without disclosing vulnerability details.

Include the Better CSR, Vite, Node and browser versions, the affected mode, a minimal reproduction with synthetic data, and the expected and observed behavior. Remove API keys, cookies, private URLs, user data and access tokens from all examples. Do not attach unsanitized network archives or production traces.

To disable early work, remove the plugin or set `enabled: false`, rebuild and replace the affected HTML and bundles together. Review any static hosting caches serving old pages. In an already loaded document the `better-csr:disable` event revokes unclaimed work. Requests already received by a server cannot be undone.

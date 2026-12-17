# Generate the mobile and web screen atlas

Run `pnpm --filter @pathmark/web exec playwright install chromium`, then `pnpm web:atlas`. The command builds the app and runs Playwright against it with synthetic public host settings using synthetic sign-in and API responses. It writes `artifacts/design/pathmark-app-atlas.html` and `artifacts/design/screens/` locally. Open the HTML directly in a browser. Generated output is ignored; do not commit captures from a real deployment.

The web panels are browser captures. The mobile panels are schematics based on the Expo Router routes, not screenshots of a physical device. Neither verifies native layout, accessibility, device permissions, or walk accuracy. Apply the [design checklist](design-guide.md#accessibility-and-review) and [release validation register](../status.md) separately.

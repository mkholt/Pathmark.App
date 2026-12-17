# Pathmark web app

The public site and private workspace are one Vike/React app and one deployment artifact. Mantine/Lucide and shared brand tokens remain in the workspace. Public pages are prerendered with readable HTML; private pages are signed-out client shells and obtain private data through the inferred tRPC contract only.

| Route | Screen |
| --- | --- |
| `/` | Presentation / About |
| `/privacy/`, `/terms/` | Public notices, no login required |
| `/app` | Sign-in / Overview |
| `/app/maps` | Maps, create/edit, area setup, invitations/join, GPX coverage reporting |
| `/app/walks` | Manual private walk records |
| `/app/settings` | Admin-only system settings |

The API serves `dist/client` on the same origin, including assets, sitemap and page-context files. Public `/privacy/` and `/terms/` URLs are preserved; the never-deployed workspace has no legacy redirects. API and mobile contracts/security are unchanged. The review tool remains separate and local.

## Report coverage from GPX

In **Maps**, choose **Report coverage from GPX** on a reviewed map you can walk. Choose a UTF-8 GPX track up to 5 MB with timestamped track points, then select **Review coverage**. Check the matched roadway count and distance before selecting **Share coverage**. Waypoints and planned routes are not coverage; separate track segments are matched independently.

Pathmark processes the file in your browser. Sharing sends confirmed required-roadway IDs and walk metadata, not the file, filename or raw GPS points. The recorded distance can include roadway already covered and does not prove delivery.

## Local development

From the workspace root: `pnpm api:dev`, then `pnpm web:dev` in another terminal. Open `https://localhost:5174`; local self-signed HTTPS preserves Secure cookies. Vite proxies `/api` to `127.0.0.1:7240`. Never expose the dev servers publicly.

`pnpm web:build` builds the whole app; `pnpm web:test` runs synthetic browser workflows (build first). `pnpm deploy:check` builds and validates the publication details.

See [deployment steps](../../docs/deployment/README.md) and [variables](../../docs/deployment/variables.md), [API setup](../api/README.md) and [screen atlas](../../docs/design/screen-atlas.md). Run `pnpm web:atlas` to regenerate the synthetic screenshot atlas; it never authenticates to Google or reads private location data.

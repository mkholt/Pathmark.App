# Deploy Pathmark

One HTTPS origin, one web build, one Fastify process. Public: `/`, `/privacy/`, `/terms/`. Workspace: `/app`. API: `/api/trpc/*`. The local review tool is not deployed. Public URLs are preserved; no legacy workspace routes are retained.

## Recommended: download a GitHub build

Use [GitHub builds and downloads](github-builds.md) for a ready-to-run server archive and a
signed standalone APK. The server runs on Node 24 or 26. No checkout, pnpm or on-host build is needed.
The archive sets production mode and the public OAuth client ID. Set the site origin, operator name and contact email on the host.

## Run the server as a service

For the compiled server archive on Linux, see [Run Pathmark as a systemd service](systemd-service.md).

## HTTPS on an existing Apache host

Use the [Apache reverse proxy guide](apache-reverse-proxy.md) for either deployment method.

## Source-based deployment (alternative)

1. **Prepare the host.** Install Node 24 and pnpm 11.28.6. Check out the full repository, including shared packages/data. Run `pnpm install --frozen-lockfile`. Use one service instance and a private persistent SQLite directory outside release folders.
2. **Set variables.** Copy `apps/api/.env.example` to its ignored `.env` file. Follow the [variable reference](variables.md). Set `NODE_ENV=production`, an absolute `DATABASE_PATH`, `GOOGLE_CLIENT_ID`, `WEB_ORIGIN`, `OPERATOR_NAME` and `CONTACT_EMAIL`. Register this exact HTTPS origin on the Google WEB OAuth client's Authorized JavaScript origins. No client secret/callback URL is needed.
3. **Validate and build.** From the repository root:
   ```sh
   pnpm check
   pnpm deploy:check
   pnpm web:test
   ```
   Operator/contact and origin checks must pass. Review the public notices against actual hosting/retention. Deploy the API source, shared packages, dependencies and `apps/web/dist/client` together—not the static HTML alone.
4. **Start.** Run `pnpm --filter @pathmark/api start` under a service manager. It loads `apps/api/.env`; protect that file. Default listener: `127.0.0.1:7240`.
5. **Enable HTTPS.** Proxy every path unchanged to the private listener, including assets/page-context/API requests. Do not substitute the homepage for missing routes. Preserve security headers, Secure cookies and origin/CSRF checks. Disable sensitive request/body logging. Review shared proxy-IP rate limits; do not blindly trust forwarded headers.
6. **Smoke-test and back up.** Verify `/health`, public privacy/terms without login, Google sign-in, maps, logout and denied access. Restart the service and verify storage persists. Exercise a consistent private backup/restore. Phones need reachable, app-trusted HTTPS and the signed standalone native APK (GitHub or local build)—not Expo Go.

## Update or rollback

Stop the service, make a consistent database backup, deploy compatible API/web versions, restart and repeat step 6. Preserve the database, private environment and Android signing key. Database schema changes need a migration/rollback plan; copying an older release alone may not be safe.

### API diagnostics

If systemd captures the service's stderr in the journal, replace `pathmark.service` with the actual unit name:

```bash
sudo journalctl -u pathmark.service --since '1 hour ago' --output=cat \
  --grep='area_import_failed|area_publish_failed|api_request_failed|operation_counts'
```

Unexpected failures appear individually. Routine publication, coverage, sign-in, and HTTP rate-limit rejections are counted and appear in the next nonempty one-minute summary. See the [operator log reference](../../apps/api/README.md#operator-logs). Keep proxy request logging and journal access/retention under separate operator control.

**Scope:** single-instance SQLite deployment. Production retention/account lifecycle/audit, multi-instance storage, live Google, native/locked-screen collection, Family Link, field and production-signing acceptance remain separate validations; offline basemap/PMTiles is optional. Software checks do not close them.

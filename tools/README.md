# Repository tools

Run these commands from the repository root. The root `package.json` maps each `pnpm` command to its entry point.

| Task                                                         | Commands                                                                                            | Source                                                                                                                         |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Check the workspace                                          | `pnpm check`                                                                                        | [`check.ts`](check.ts) and the checks in `package.json`                                                                        |
| Import and review road graphs                                | `pnpm import:graph`, `pnpm import:osm-review`                                                       | [`import/`](import/)                                                                                                           |
| Build map and matcher artifacts                              | `pnpm tiles:build`, `pnpm overlay:export`, `pnpm matcher:export`                                    | [`tiles/`](tiles/), [`import/`](import/)                                                                                       |
| Replay synthetic fixtures or inspect private walk recordings | `pnpm replay`, `pnpm gpx:prepare`, `pnpm replay:phone`, `pnpm match:offline`, `pnpm replay:rolling` | [`replay/`](replay/)                                                                                                           |
| Build or lint Android                                        | `pnpm android:build`, `pnpm android:lint`                                                           | [`android/`](android/); see the [signing guide](../docs/deployment/android-identity.md) before using `pnpm android:key:create` |
| Build and test the server archive                            | `pnpm server:build`, `pnpm server:test`                                                             | [`deployment/`](deployment/); see the [deployment guide](../docs/deployment/README.md)                                         |
| Generate brand assets and the diagnostics reference          | `pnpm brand:css`, `pnpm brand:icons`, `pnpm diagnostics:docs`                                       | [`design/`](design/), [`diagnostics/`](diagnostics/)                                                                           |

## Reading the replay tools

Start in the command's `*-cli.ts` file (`replay/cli.ts` for `pnpm replay`). It reads arguments, calls the replay or matching code, and decides what to print. The matcher and graph types come from the same packages used by the app; the tools don't need a separate .NET project to use them.

- [`replay/cli-io.ts`](replay/cli-io.ts) handles shared file operations for the private commands: loading graphs and policies, streaming recordings, and writing new files under ignored directories without overwriting existing output.
- [`replay/offline.ts`](replay/offline.ts) runs full-walk matching. [`replay/offline-artifacts.ts`](replay/offline-artifacts.ts) formats the result for a private report and keeps terminal output separate from route geometry.
- [`replay/rolling.ts`](replay/rolling.ts) replays callback timing and compares rolling and full-walk results. [`replay/phone.ts`](replay/phone.ts) runs the older phone replay, and [`replay/gpx.ts`](replay/gpx.ts) prepares GPX as a reference rather than ground truth.

The private commands require `--consenting-adult`. GPX preparation writes to `local-traces/`; offline and rolling reports go under `.data/`; phone replay prints a summary only. Keep inputs and reports local. Use synthetic data in tests and fixtures. Replay results do not pass a field validation gate.

For new tools that use Pathmark's TypeScript packages, keep the entry point short and put matching, transformation, and formatting code in modules that tests can call directly. Keep platform setup in its native shell where it needs to call platform tooling.

## Reading the build and deployment tools

- **Server build:** `pnpm server:build` validates public settings, builds the web app, then runs [`deployment/build-server.ts`](deployment/build-server.ts). The builder bundles the API and launcher, copies the installed production dependencies and writes the archive metadata. `pnpm server:test` checks the finished directory. CI also extracts the archive into a new directory and tests it on Node 24 and 26.
- **Server install:** [`deployment/release.ts`](deployment/release.ts) handles setup and start. [`deployment/host-config.ts`](deployment/host-config.ts) guards private settings and database paths; [`deployment/systemd.ts`](deployment/systemd.ts) validates and installs the managed unit. [`deployment/systemd-units.ts`](deployment/systemd-units.ts) contains the unit text. The archive still exposes `release.mjs`; operators do not need TypeScript, pnpm or .NET.
- **Server update:** [`deployment/update-server.sh`](deployment/update-server.sh) remains a standalone Bash download. Run `bash update-server.sh update update-server` to refresh the script without deploying a release. For deployments, read the calls at the bottom in order: lock, validate the managed service, download and stage, stop the service, switch releases, then check health. The updater does not create or rotate database backups. The script runs as the operator and uses `sudo` for host changes. See the [systemd guide](../docs/deployment/systemd-service.md) for prerequisites and recovery.
- **Android:** [`android/build-ci.ts`](android/build-ci.ts) runs the signed CI build and stages the APK for [`android/verify-ci-apk.ts`](android/verify-ci-apk.ts) to check before copying it to the output directory. Local Windows build and lint commands retain their PowerShell entry points and existing signing configuration.

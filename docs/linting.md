# Code checks

Current runtime: TypeScript/Expo Router with generated SDK Android output; no owned Kotlin collector.

## Repository checks

`pnpm check` runs ESLint/Prettier, fixture privacy checks, reproducible launcher-icon checks, workspace
TypeScript checks and domain/API tests. Browser workflows are separate (`pnpm web:test`). Tools/dependency
versions are pinned; use the frozen lockfile and hoisted pnpm layout.

React Hooks and typed async rules apply; mobile code cannot use console logging. CommonJS remains allowed
for Expo entry/config plugins. Real traces, private key/env/SQLite files and generated Android output stay
ignored. There are no raw-location fixtures/diagnostics or hidden private-artifact build dependencies.

## Android

Use Expo CNG from committed config/plugins. `pnpm android:lint` checks generated SDK Android code/API/manifest
usage on ARM64; local release packaging runs lint plus release compilation/signature/embedded-JS checks.
Run Expo install --check and Expo Doctor before accepting dependency configuration. Do not hand-edit generated
Android output or reintroduce the old custom Kotlin module/ktlint pipeline from historical records.

Local JDK/SDK setup is required. APK generation is not physical-device collection, appearance or accuracy
acceptance. [current validation status](status.md) records the separate gates.

## GitHub

**Repository checks** (`.github/workflows/checks.yml`) and **Administration checks**
(`.github/workflows/administration.yml`) run on pull requests, pushes to `main`, and manual dispatches.
Feature-branch pushes do not start a second run alongside the PR run. Repository checks covers API typechecking
and integration tests through `pnpm check`; Administration checks verifies the production web build and runs
browser workflows with synthetic data.

**Expo Android lint** reports a check on every Repository checks run but skips Android setup and Gradle lint
when the diff does not touch the mobile app, shared packages, Android build tooling or workspace dependency
configuration. Manual runs and pushes without a usable comparison base run Android lint in full.

SHA-pinned Actions use Node 24/JDK 17/SDK 37; PR jobs receive no signing secrets or release uploads.
The manual default-branch workflows **Build server archive** and **Build Android APK** publish GitHub releases
independently. Update any required branch status from `M0 checks` to `Repository checks` when adopting the rename.

PowerShell/Groovy helpers are not covered by ESLint. Source regression/syntax checks and native builds cover
specific safeguards; they are not a comprehensive script-security audit. PSScriptAnalyzer remains an optional
tooling improvement, not an excuse to restore retired native runtime architecture.

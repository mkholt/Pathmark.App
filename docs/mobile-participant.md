# Mobile participant setup

See the [shared design guide](design/design-guide.md) and [validation register](status.md).

## Configure and build

1. Configure/start the TypeScript API using `apps/api/.env.example`; use the same public WEB
   OAuth client ID for API/native login and register the exact deployed web origin (ADR 0008).
2. In ignored `apps/mobile/.env`, set `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`. Register Android
   package **`dk.pathmark.app` + signing certificate**. The APK does not contain a server address.
3. Use `pnpm android:build` for a locally signed standalone APK or [GitHub downloads](deployment/github-builds.md).
   Local builds require existing signing configuration; they never create/replace a key. Optional deliberate
   new-key creation and installation transition are documented in [identity/signing](deployment/android-identity.md).
4. Development: `pnpm --filter @pathmark/mobile start` with a local native development build. Expo Go cannot
   provide the required MapLibre/Google/background modules. No EAS requirement has been introduced.
5. Regenerate Android using Expo CNG after config/dependency changes. For the package transition, generate a
   clean native project using `pnpm --filter @pathmark/mobile exec expo prebuild --clean --platform android --no-install`.
   Only generated Android output is replaced; signing/storage backups outside it must remain untouched.

Start is available only for a reviewed area with a downloaded map.

## Connect on first launch

1. Install the APK from your organizer. On the deployed homepage, open **Android setup**.
2. If the page is on another device, scan its QR code with your phone’s camera. On your phone,
   tap **Open in Pathmark**. Or type or paste the server address shown on the page.
3. Check the exact HTTPS address against the one supplied by your organizer and tap **Use this server**.
   Then sign in with Google. Local development also needs a reachable HTTPS origin trusted by the
   phone; localhost on the phone is not the development computer.

The address is saved locally. To correct or change it, sign out and use **Reset server address**.
Saved walks are scoped to the original server and account; resetting the address does not stop a walk
or remove saved walks. Older builds did not store the origin of pending walks. Those records stay on
the device and are not adopted or uploaded after setup. Share any pending walks with the old build
before upgrading. Stop and final save still work without an address or network connection.

## Troubleshoot sign-in

On the sign-in screen, tap **Continue with Google**, then **Sign-in diagnostics**. The report shows
which step failed or is still in progress, and whether the app currently has an active session.
If it says **Signed in to Pathmark**, tap **Open Areas**. If the sign-in screen returns, open
**Sign-in diagnostics** again and use **Copy report** to share the updated report with your
organizer or server operator. The app keeps only the latest attempt in memory. The report
contains no account details, tokens, server address, or raw errors, and is not uploaded automatically.

- **Configure Google sign-in / Check Google Play Services / Sign in with Google:** the app has not
  contacted Pathmark. Check the build's Google Web client ID, the installed APK's package and signing
  certificate registration, or Google Play Services, depending on the failed step.
- **Get a Google ID token for Pathmark:** the Google prompt succeeded, but the app could not obtain
  a usable token from the same Google account. Retry sign-in and share the step and code if it repeats.
- **Contact the Pathmark server:** no HTTP response was available to the app. Check that the saved
  HTTPS address opens on the same phone and does not redirect or show a certificate warning.
- **Verify the session with Pathmark:** an HTTP response arrived. `401 UNAUTHORIZED` means there
  was no verified Pathmark session; the operator should check Google token verification and the
  configured Web client ID. `403 FORBIDDEN` means the account lacks beta access. If the app received
  an HTTP status without a Pathmark rejection code, check the server and reverse proxy's API routing
  and response, not just whether the homepage opens.
- **Save the account on this device / Mark the server verified on this device:** Pathmark accepted
  sign-in, but the phone could not finish saving it. Retry and share the report if it repeats.
- **Keep the session active:** sign-in finished, but the app cleared the session afterward. A
  report with `401 UNAUTHORIZED` points to a later server rejection. A Google token or account
  code means the app could not restore the same Google sign-in for a later request.

## Participant workflow

- Sign in with Google and review and redeem an invitation. Create and review maps in the web workspace; drafts are not listed on Android.
  Creator and Walker capabilities remain independent per map; the account is only admin/non-admin.
- Open an area online to cache graph/access/shared coverage. Offline labels retain fetch age; reconnect
  to revalidate. Server-denied access is never disguised as offline access.
- If the creator has saved a split, tap **Choose a walking route**, select a route, then tap
  **Start route walk**. The map fits the route and only shows and counts its roadway sections.
  Tap the recenter icon to follow your position. **Whole area** remains available. New splits
  appear after refreshing online; an active or saved walk keeps the route it started with.
- Explicitly Start from the visible Android app with precise location/device location enabled. Matching
  uses the selected reviewed graph and is independent of OpenFreeMap imagery/network availability. On a whole-area walk, the map zooms to the first usable location and follows fresh fixes. Touching the map (including panning, zooming, or selecting a roadway) pauses camera follow without pausing the walk or the marker. Use the recenter icon to follow again. Opening or closing the map key does not change camera follow. The status shows an estimated road name only when nearby reviewed geometry is unambiguous. This display does not mark coverage.
- A walk uses the area’s saved shared coverage at Start. The app warns if all required roadway
  sections in the route or area were already marked, or when matching confirms an overlap.
  **Dismiss warning** hides it for that walk without stopping collection. **Phone alert for shared
  coverage** is on by default. Before starting, turn it off **For this walk** or **Always** on this
  device. Use the same switch to turn it back on. If Android allows notifications, it can show one
  local alert even in the background. No push server or internet connection is needed. Turning off
  or denying phone alerts does not hide the in-app warning.
- Stop remains available across screens and offline. It unregisters local collection before final save;
  final-tail completion/loss/abstention/retry status is separate. Interruptions require a new explicit Start.
- Finalized closed walks enter the original-owner outbox. Explicitly share saved walks; only a durably
  stored server receipt changes Sharing pending to Shared coverage updated. Failures preserve the payload.
- **Uploaded walks** requires a connection. **Hide walk** only changes your history; use **Show hidden
  walks** and **Unhide walk** to bring it back. **Undo coverage** removes the uploaded contribution from
  the shared area map, not the receipt or local saved review. Other walks and manual coverage still
  count. **Re-add coverage** restores the original contribution on its saved map version. Undo and
  re-add require current walker access or an administrator. **Delete walk** permanently removes the
  uploaded record only after undo; it cannot be re-added afterward. Android removes its copy when
  deleting in the app or when opening the saved detail online after a deletion elsewhere. This
  does not remove separate private GPS recordings.
- Manual walk records do not collect GPS/update coverage. Sign-out clears private account/cache views but
  does not stop collection or silently delete recordings/outbox; another login cannot submit that work.

## Private GPS debugging

On Android, sign in as an administrator and open **Account → Debugging**. No build setting is needed.

1. Choose **Record a GPS trace**, then open an area with a reviewed, downloaded map.
2. For your own consenting adult test walk only, check **Test recording for this walk** before pressing **Start test walk**. The box is off by default and must be checked again for each walk. Never enable it for children or other participants.
3. Press **Stop** to seal the recording. Open **Debugging → Private recordings** to export a private JSONL file or delete the local copy. Exports contain raw locations; keep them out of Git, logs, and ordinary diagnostics.

The recorder saves the events delivered by Android in callback order, including events the matcher rejects, up to its storage limit. It does not guarantee gap-free device sampling. Sharing sends only confirmed roadway coverage, never raw GPS.

## Boundaries and validation

Coverage is visited roadway alignment, not houses, postbox visits or delivery completion. Full offline basemaps are optional; provider
attribution remains visible. Compatibility schema IDs are explained in [matching](mobile/matching.md).

Run `pnpm check`, browser workflows, Expo dependency/Doctor checks and `pnpm android:lint`. A native build
must verify certificate, embedded JS, package, permissions and launcher resources. Phone install/layout,
live Google, locked-screen/OEM/battery, accuracy/negative cases, supervised devices, real hosted deployment
and operational signing/storage need their own evidence; see [the current validation register](status.md).

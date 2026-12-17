# Android identity and signing

Pathmark uses package `dk.pathmark.app`, deep-link scheme `pathmark`, and the shared Pathmark launcher, adaptive, and themed icons. Register the package and the signing certificate with Google. The app uses the public web OAuth client ID; never include a client secret.

## Build and update

- Use the same package and signing key for in-place updates. Set a version code higher than the installed build. A new GitHub repository starts a new Actions run-number sequence; do not assume its default version code upgrades an existing install.
- `pnpm android:build` requires an existing private signing configuration. Its default is `builds/local-signing/signing.json`. Local and GitHub builds do not generate or rotate keys, and release builds have no debug-key fallback.
- Keep the keystore, credentials, OAuth setup, and official build artifacts in the official distribution channel. Back up the keystore privately and verify that you can recover it without copying it into Git.
- A different Android package does not migrate another package's data or pending walks. Back up any needed private exports before removing an older app.

## Create a separate key only when intended

For a new distribution identity, run `pnpm android:key:create` explicitly. It refuses to overwrite an existing destination. Then supply the new private configuration deliberately, for example:

```powershell
pnpm android:build -SigningPath .\builds\signing\pathmark-app\signing.json
```

Verify the signed APK's package, version code, and certificate before distribution. Signing, installation, and locked-screen collection are separate acceptance checks.

import { verifyCiApk } from '../tools/android/verify-ci-apk.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { verifyLauncherResources } from '../tools/android/verify-launcher-resources.ts';
const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
test('SDK 58 app uses Expo Router with background task bootstrap, not custom navigation', () => {
  const pkg = JSON.parse(read('apps/mobile/package.json')) as {
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
  };
  assert.match(pkg.dependencies.expo, /^58\.\d+\.\d+$/);
  assert.match(pkg.dependencies['react-native'], /^0\.88\.\d+$/);
  assert.match(pkg.dependencies['expo-router'], /^58\.\d+\.\d+$/);
  assert.equal(pkg.devDependencies['@react-native/metro-config'], pkg.dependencies['react-native']);
  const entry = read('apps/mobile/index.ts');
  assert.ok(entry.indexOf('background-tasks') < entry.indexOf('expo-router/entry'));
  assert.ok(existsSync(new URL('../apps/mobile/app/index.tsx', import.meta.url)));
  assert.match(read('apps/mobile/app/_layout.tsx'), /expo-router\/stack/);
  assert.ok(!existsSync(new URL('../apps/mobile/App.tsx', import.meta.url)));
});
test('Runtime collection/notification code uses Expo SDK and no local Kotlin module', () => {
  assert.ok(!existsSync(new URL('../apps/mobile/modules/spike-tracking', import.meta.url)));
  const source = read('apps/mobile/src/tracking.ts');
  assert.match(source, /expo-location/);
  assert.doesNotMatch(source, /expo-notifications|registerTaskAsync|setNotificationCategoryAsync/);
  assert.match(source, /stopLocationUpdatesAsync/);
  assert.match(source, /foregroundService/);
  assert.match(source, /killServiceOnDestroy: false/);
  assert.doesNotMatch(source, /requireNativeModule|requestBackgroundPermissionsAsync/);
  assert.match(read('apps/mobile/app.config.js'), /isAndroidBackgroundLocationEnabled: false/);
});
test('Background handlers are at module scope and do not import React or routes', () => {
  const source = read('apps/mobile/src/background-tasks.ts');
  assert.match(source, /TaskManager.defineTask/);
  assert.doesNotMatch(source, /addNotificationResponseReceivedListener|NOTIFICATION_TASK/);
  assert.doesNotMatch(source, /from ['"]react|from ['"].*app\//);
});
test('Diagnostics save quality/state only; raw positions are not persisted', () => {
  const source = read('apps/mobile/src/tracking-store.ts');
  assert.match(source, /expo-sqlite/);
  assert.doesNotMatch(source, /latitude|longitude|idToken|googleSubject|googleEmail/);
  assert.doesNotMatch(read('apps/mobile/src/tracking-model.ts'), /latitude|longitude/);
});
test('Android authentication uses the maintained Google SDK without the standalone sign-in test', () => {
  const session = read('apps/mobile/src/api/session.tsx');
  assert.match(session, /@react-native-google-signin\/google-signin/);
  assert.match(session, /GoogleSignin\.configure\(\{ webClientId: clientId \}\)/);
  assert.match(session, /GoogleSignin\.signIn\(\)/);
  assert.match(session, /GoogleSignin\.signOut\(\)/);
  assert.doesNotMatch(session, /scopes:|console\.|revokeAccess\(/);
  assert.doesNotMatch(read('apps/mobile/app/_layout.tsx'), /google-test/);
  assert.doesNotMatch(read('apps/mobile/app/debugging.tsx'), /Google compatibility|google-test/);
  assert.ok(!existsSync(new URL('../apps/mobile/app/google-test.tsx', import.meta.url)));
});
test('Release validation enforces expected certificate, embedded JS and maintained SDK services', () => {
  const source = read('tools/android/verify-apk.ps1');
  assert.match(source, /actualCertificate -ne \$expectedCertificate/);
  assert.match(source, /assets\/index.android.bundle/);
  assert.match(source, /ic_launcher_foreground/);
  assert.match(source, /ic_launcher_monochrome/);
  assert.match(source, /expo.modules.location.services.LocationTaskService/);
  assert.doesNotMatch(source, /expo.modules.notifications.service.NotificationsService/);
  assert.match(source, /customRuntimeModulePresent = \$false/);
});
test('Local builds preserve signing guards, linting and short Windows dependency paths', () => {
  assert.match(
    read('apps/mobile/plugins/release-signing.gradle'),
    /signingConfig signingConfigs.pathmarkRelease/,
  );
  assert.match(read('tools/android/build-android.ps1'), /:app:lintDebug/);
  assert.match(read('pnpm-workspace.yaml'), /virtualStoreDirMaxLength: 32/);
});

test('App UI is English-only with in-app Stop and no language selector', () => {
  const route = read('apps/mobile/src/components/collection-safety.tsx');
  assert.match(route, /tracking\.stopTracking\(\)/);
  assert.doesNotMatch(route, /setLanguage|Notification language|Stop sporing|Two notifications/);
  const model = read('apps/mobile/src/tracking-model.ts');
  assert.doesNotMatch(model, /runtimeId|language:|NOTIFICATION_TASK|STOP_ACTION/);
  assert.doesNotMatch(
    read('apps/mobile/src/tracking-controller.ts'),
    /runtimeId|showControl|dismissControl/,
  );
});

test('Expo persisted location jobs require the boot permission without adding app auto-start logic', () => {
  const config = read('apps/mobile/app.config.js');
  const permissions = config.slice(
    config.indexOf('permissions:'),
    config.indexOf('blockedPermissions:'),
  );
  const blocked = config.slice(config.indexOf('blockedPermissions:'), config.indexOf('plugins:'));
  assert.match(permissions, /'RECEIVE_BOOT_COMPLETED'/);
  assert.doesNotMatch(blocked, /RECEIVE_BOOT_COMPLETED/);
  const verification = read('tools/android/verify-apk.ps1');
  assert.match(
    verification,
    /@\('ACCESS_FINE_LOCATION','FOREGROUND_SERVICE','FOREGROUND_SERVICE_LOCATION','RECEIVE_BOOT_COMPLETED','POST_NOTIFICATIONS'\)/,
  );
  assert.doesNotMatch(
    read('apps/mobile/src/background-tasks.ts'),
    /BOOT_COMPLETED|startLocationUpdatesAsync/,
  );
});

test('Sign-in support can still copy the report from a real sign-in attempt', () => {
  const source = read('apps/mobile/app/sign-in-diagnostics.tsx');
  assert.match(source, /from 'expo-clipboard'/);
  assert.match(source, /Clipboard\.setStringAsync/);
  assert.match(source, /Report copied/);
  assert.doesNotMatch(source, /GoogleSignin|runGoogleProbe/);
});

test('Expo background adapter calls local matching without importer, map or network dependencies', () => {
  const tracking = read('apps/mobile/src/tracking.ts');
  assert.match(tracking, /match\.matcher\.ingest\(fixes, state.sessionId\)/);
  assert.doesNotMatch(
    tracking,
    /controller\.ingest\(diagnostics\)|fetch\(|tools\/import|roadway-map/,
  );
  const projection = read('apps/mobile/src/matching/project-fix.ts');
  assert.match(projection, /@pathmark\/graph-codec\/projection/);
  assert.doesNotMatch(projection, /node:|tools\/import|fetch\(|console\./);
  const storage = read('apps/mobile/src/matching/sql-walk-store.ts');
  assert.match(storage, /withExclusiveTransactionAsync/);
  assert.match(storage, /revision !== before\.revision/);
  assert.doesNotMatch(storage, /latitude|longitude|accuracyM|fetch\(|console\./);
});

test('live HMM uses runtime-portable policy hashing and schedules tail only after confirmed Stop', () => {
  assert.match(read('apps/mobile/src/tracking.ts'), /new LiveHmmMatcher/);
  const stop = read('apps/mobile/src/tracking.ts');
  assert.match(
    stop,
    /const status = await controller\.stopTracking\(options\);\s*queueFinalization\(status\);\s*return status;/,
  );
  assert.match(stop, /void matchingRuntime\(\)[\s\S]*?matcher\.scheduleFinalization\(status\)/);
  const service = read('apps/mobile/src/matching/live-hmm.ts');
  assert.match(service, /setTimeout\(/);
  assert.match(service, /before.state.phase !== 'stopped'/);
  assert.doesNotMatch(
    read('packages/offline-matcher/src/coverage-relevance.ts'),
    /node:crypto|require\(/,
  );
  assert.doesNotMatch(stop, /demo|localSamplePacket/);
});

test('live-test UI exposes final-write retry without reopening collection or hiding lost/abstained tails', () => {
  const source = read('apps/mobile/app/walk.tsx');
  assert.match(source, /Retry final save/);
  assert.match(source, /progress\.finalizationFailed/);
  assert.match(source, /unconfirmed fixes were lost/);
  const facade = read('apps/mobile/src/tracking.ts');
  assert.match(facade, /retryFinalization: async/);
  const retry = facade.slice(
    facade.indexOf('retryFinalization:'),
    facade.indexOf('getDisplayState:'),
  );
  assert.doesNotMatch(retry, /startTracking|startLocationUpdatesAsync/);
  assert.match(retry, /scheduleFinalization/);
});

test('participant navigation retains always-visible local Stop and isolates test recording', () => {
  const layout = read('apps/mobile/app/_layout.tsx');
  assert.match(layout, /<CollectionSafety>\s*<Stack[\s\S]*<\/Stack>\s*<\/CollectionSafety>/);
  assert.doesNotMatch(layout, /name="(?:create-area|setup-area)"/);
  const safety = read('apps/mobile/src/components/collection-safety.tsx');
  assert.match(safety, /tracking\.stopTracking\(\)/);
  assert.match(safety, /needsStopRecovery[\s\S]*title=\{busy \? 'Stopping…' : 'Stop'\}/);
  assert.doesNotMatch(safety, /submitCoverage|fetch\(|\.mutate\(/);
  assert.match(
    read('apps/mobile/src/area-collection.ts'),
    /tracking\.startTracking\(async \(\) => \{\s*const packet = .*cachedMapPacket/,
  );
  assert.doesNotMatch(read('apps/mobile/app/walk.tsx'), /recordGps|GpsRecordings/);
  assert.match(read('apps/mobile/app/private-recordings.tsx'), /<GpsRecordings/);
  assert.doesNotMatch(read('apps/mobile/app/private-recordings.tsx'), /startTracking/);
  assert.match(read('apps/mobile/src/map-cache.ts'), /return id \? cachedMapPacket\(id\) : null/);
});

test('Android account confirms sign-out and stops collection before clearing the account', () => {
  const account = read('apps/mobile/app/account.tsx');
  assert.match(
    account,
    /Alert\.alert\([\s\S]*?Signing out stops any walk in progress[\s\S]*?text: 'Cancel'[\s\S]*?onPress: \(\) => void auth\.signOut\(\)/,
  );
  const session = read('apps/mobile/src/api/session.tsx');
  const signOut = session.slice(
    session.indexOf('const signOut ='),
    session.indexOf('async function saveConnection'),
  );
  assert.match(
    signOut,
    /await tracking\.withWalkStopped\(async \(\) => \{[\s\S]*?setActive\(null\)[\s\S]*?clearAccount\(\)/,
  );
  const tracking = read('apps/mobile/src/tracking.ts');
  assert.match(
    tracking,
    /startGate\.whileBlocked\(async \(\) => \{\s*await stopTracking\(\{ onlyIfActive: true \}\);\s*return action\(\);/,
  );
});

// Launcher resources must be derived from the shared roadmark, not a stock Expo asset.
test('Android identity config uses the shared Pathmark launcher and adaptive/themed icons', () => {
  const load = createRequire(import.meta.url);
  const config = (
    load('../apps/mobile/app.config.js') as (options: { config: object }) => {
      name: string;
      slug: string;
      scheme: string;
      icon: string;
      android: {
        package: string;
        adaptiveIcon: { foregroundImage: string; monochromeImage: string; backgroundColor: string };
      };
    }
  )({ config: {} });
  assert.equal(config.name, 'Pathmark');
  assert.equal(config.slug, 'pathmark');
  assert.equal(config.scheme, 'pathmark');
  assert.equal(config.android.package, 'dk.pathmark.app');
  assert.match(read('apps/mobile/src/tracking-model.ts'), /'pathmark-location-v2'/);
  assert.match(read('apps/mobile/src/tracking-store.ts'), /'pathmark-walks-v2.db'/);
  assert.equal(config.android.adaptiveIcon.backgroundColor, '#183d2a');
  for (const file of [
    config.icon,
    config.android.adaptiveIcon.foregroundImage,
    config.android.adaptiveIcon.monochromeImage,
  ]) {
    assert.ok(file.replaceAll('\\', '/').includes('/packages/brand/app-icons/'));
    const png = readFileSync(file);
    assert.equal(png.subarray(1, 4).toString(), 'PNG');
    assert.equal(png.readUInt32BE(16), 1024);
    assert.equal(png.readUInt32BE(20), 1024);
  }
});

const launcherDump = [
  'Binary APK',
  'Package name=dk.pathmark.app id=7f',
  '  type mipmap id=0e entryCount=4',
  '    resource 0x7f0e0000 mipmap/ic_launcher',
  '    resource 0x7f0e0001 mipmap/ic_launcher_foreground',
  '    resource 0x7f0e0002 mipmap/ic_launcher_round PUBLIC',
  '    resource 0x7f0e0003 mipmap/ic_launcher_monochrome',
].join('\n');

test('CI verifies the signed APK using AAPT2, not rewritten ZIP resource paths', () => {
  const certificate = 'ab'.repeat(32);
  const config = {
    expectedCertificate: certificate,
    architectures: 'arm64-v8a',
    version: '1.2.3',
    versionCode: 12,
  };
  const badging = [
    "package: name='dk.pathmark.app' versionCode='12' versionName='1.2.3'",
    ...[
      'ACCESS_FINE_LOCATION',
      'FOREGROUND_SERVICE',
      'FOREGROUND_SERVICE_LOCATION',
      'RECEIVE_BOOT_COMPLETED',
      'POST_NOTIFICATIONS',
    ].map((permission) => `uses-permission: name='android.permission.${permission}'`),
  ].join('\n');
  function capture(command: string, args: string[]) {
    if (command.endsWith('apksigner'))
      return `Signer #1 certificate SHA-256 digest: ${certificate}`;
    if (command === 'unzip') return 'assets/index.android.bundle\nlib/arm64-v8a/module.so\n';
    if (!command.endsWith('aapt2')) throw new Error('Unexpected APK inspection command');
    if (args.join(' ') === 'dump resources --no-values signed.apk') return launcherDump;
    if (args.join(' ') === 'dump badging signed.apk') return badging;
    throw new Error('Unexpected AAPT2 flags');
  }
  assert.deepEqual(verifyCiApk('signed.apk', '/sdk/build-tools', config, capture), {
    certificateSha256: certificate,
    architectures: ['arm64-v8a'],
  });
  assert.throws(
    () =>
      verifyCiApk('signed.apk', '/sdk/build-tools', { ...config, architectures: 'x86' }, capture),
    /APK ABI selection/,
  );
  assert.throws(
    () => verifyCiApk('signed.apk', '/sdk/build-tools', { ...config, versionCode: 13 }, capture),
    /APK identity\/version\/release/,
  );
});

test('AAPT2 launcher verification rejects a lookalike, wrong type or foreign package', () => {
  for (const decoy of [
    'mipmap/ic_launcher_monochrome_extra',
    'drawable/ic_launcher_monochrome',
    'mipmap/ic_launcher_monochrome_other\nPackage name=foreign.resources id=80\n' +
      '    resource 0x800e0000 mipmap/ic_launcher_monochrome',
  ]) {
    assert.throws(
      () =>
        verifyLauncherResources(
          launcherDump.replace('mipmap/ic_launcher_monochrome', decoy),
          'dk.pathmark.app',
        ),
      /APK launcher resource is missing: ic_launcher_monochrome$/,
    );
  }
});

test('builds never generate signing keys and active tooling uses release names', () => {
  const local = read('tools/android/build-android.ps1');
  assert.doesNotMatch(local, /genkeypair|RandomNumberGenerator|PATHMARK_SPIKE/);
  assert.match(local, /Signing configuration is missing/);
  assert.match(local, /builds\/local-signing\/signing.json/);
  assert.match(local, /'prebuild'/);
  assert.match(local, /pathmark-release.apk/);
  const ci = read('tools/android/build-ci.ts') + read('tools/android/verify-ci-apk.ts');
  assert.doesNotMatch(ci, /genkeypair|PATHMARK_SPIKE|dk\.pathmark\.spike/);
  assert.match(ci, /dk\.pathmark\.app/);
  const signing = read('apps/mobile/plugins/release-signing.gradle');
  assert.doesNotMatch(signing, /PATHMARK_SPIKE|pathmarkSpike/);
  assert.match(signing, /PATHMARK_ANDROID_STORE_PASSWORD/);
  const creation = read('tools/android/create-signing-key.ps1');
  assert.match(creation, /destination already exists/);
  assert.match(creation, /builds\/signing/);
  assert.match(creation, /SetAccessRuleProtection\(\$true, \$false\)/);
  assert.match(creation, /check-ignore --no-index/);
  assert.match(creation, /-storepass:env PATHMARK_ANDROID_STORE_PASSWORD/);
  assert.doesNotMatch(creation, /Remove-Item|Move-Item|-storepass\s+\$/);
});

test('private signing key formats and configuration are ignored and not tracked', () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const tracked = spawnSync(
    'git',
    [
      'ls-files',
      '--',
      '*.keystore',
      '*.jks',
      '*.p12',
      '*.pfx',
      '*.pkcs12',
      '*.key',
      '*.pem',
      'signing.json',
      '**/signing.json',
    ],
    { cwd: root, encoding: 'utf8' },
  );
  assert.equal(tracked.status, 0);
  assert.equal(tracked.stdout.trim(), '', 'Signing material must never be tracked.');
  const ignore = read('.gitignore');
  for (const pattern of [
    '*.keystore',
    '*.jks',
    '*.p12',
    '*.pfx',
    '*.pkcs12',
    '*.key',
    '*.pem',
    'signing.json',
    'builds/',
  ])
    assert.ok(ignore.split(/\r?\n/).includes(pattern), pattern);
});

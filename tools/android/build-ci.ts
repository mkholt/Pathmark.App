// Linux GitHub runner only. The local Windows command uses its existing signing configuration.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readAndroidBuildConfig } from '../deployment/build-config.ts';
import { packageName, verifyCiApk } from './verify-ci-apk.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const android = join(root, 'apps/mobile/android');
const output = join(root, 'builds/android');
const apkName = 'pathmark-release.apk';

function runnerSettings(env: NodeJS.ProcessEnv) {
  const requiredSecrets = [
    'PATHMARK_ANDROID_KEYSTORE_BASE64',
    'PATHMARK_ANDROID_STORE_PASSWORD',
    'PATHMARK_ANDROID_KEY_ALIAS',
    'PATHMARK_ANDROID_KEY_PASSWORD',
  ];
  const missing = requiredSecrets.filter((name) => !env[name]?.trim());
  const {
    RUNNER_TEMP,
    ANDROID_HOME,
    JAVA_HOME,
    PATHMARK_ANDROID_KEYSTORE_BASE64,
    PATHMARK_ANDROID_KEY_ALIAS,
  } = env;
  if (missing.length || !PATHMARK_ANDROID_KEYSTORE_BASE64 || !PATHMARK_ANDROID_KEY_ALIAS) {
    throw new Error(
      `Missing GitHub Actions signing secrets: ${missing.join(', ')}. No key generation or debug fallback is permitted.`,
    );
  }
  if (!RUNNER_TEMP || !ANDROID_HOME || !JAVA_HOME) {
    throw new Error('GitHub Android runner setup is incomplete.');
  }
  return {
    scratchRoot: resolve(RUNNER_TEMP),
    tools: join(ANDROID_HOME, 'build-tools/37.0.0'),
    keytool: join(JAVA_HOME, 'bin/keytool'),
    encodedKey: PATHMARK_ANDROID_KEYSTORE_BASE64,
    keyAlias: PATHMARK_ANDROID_KEY_ALIAS,
  };
}

function commandRunner(env: NodeJS.ProcessEnv) {
  return function run(command: string, args: string[], cwd = root, capture = false) {
    const result = spawnSync(command, args, {
      cwd,
      env,
      encoding: 'utf8',
      // APK resource and ZIP listings can exceed Node's default 1 MiB capture limit.
      maxBuffer: 16 * 1024 * 1024,
      stdio: capture ? 'pipe' : 'inherit',
    });
    if (result.error || result.status !== 0) {
      const reason =
        result.signal ?? (result.error ? 'launch or capture error' : `exit ${result.status}`);
      throw new Error(`${command} failed (${reason}); private verification output is not printed.`);
    }
    return result.stdout ?? '';
  };
}

async function main() {
  if (process.platform !== 'linux')
    throw new Error('Use pnpm android:build for local Windows builds.');
  const config = readAndroidBuildConfig(process.env);
  const runner = runnerSettings(process.env);
  const scratch = await mkdtemp(join(runner.scratchRoot, 'pathmark-signing-'));
  if (
    dirname(scratch) !== runner.scratchRoot ||
    !scratch.startsWith(join(runner.scratchRoot, 'pathmark-signing-'))
  ) {
    throw new Error('Unsafe signing cleanup path.');
  }

  const keystore = join(scratch, 'release.keystore');
  const env: NodeJS.ProcessEnv = { ...process.env, PATHMARK_ANDROID_STORE_FILE: keystore };
  delete env.PATHMARK_ANDROID_KEYSTORE_BASE64;
  const run = commandRunner(env);
  const capture = (command: string, args: string[]) => run(command, args, root, true);
  try {
    await writeFile(keystore, Buffer.from(runner.encodedKey, 'base64'), { mode: 0o600 });
    const certificate = join(scratch, 'certificate.der');
    capture(runner.keytool, [
      '-exportcert',
      '-keystore',
      keystore,
      '-alias',
      runner.keyAlias,
      '-storepass:env',
      'PATHMARK_ANDROID_STORE_PASSWORD',
      '-file',
      certificate,
    ]);
    const fingerprint = createHash('sha256')
      .update(await readFile(certificate))
      .digest('hex');
    if (fingerprint !== config.expectedCertificate) {
      throw new Error('Injected key does not match the expected existing certificate.');
    }

    run(
      './gradlew',
      [
        ':app:lintRelease',
        ':app:assembleRelease',
        '--no-daemon',
        '--max-workers=2',
        '--console=plain',
        `-PreactNativeArchitectures=${config.architectures}`,
      ],
      android,
    );
    const candidate = join(scratch, apkName);
    await cp(join(android, 'app/build/outputs/apk/release/app-release.apk'), candidate);
    const verified = verifyCiApk(candidate, runner.tools, config, capture);
    const apkSha256 = createHash('sha256')
      .update(await readFile(candidate))
      .digest('hex');

    await mkdir(output, { recursive: true });
    await cp(candidate, join(output, apkName));
    await writeFile(join(output, 'SHA256SUMS.txt'), `${apkSha256}  ${apkName}\n`);
    const info = {
      schemaVersion: 1,
      sourceRevision: env.GITHUB_SHA,
      embeddedBuildRevision: env.EXPO_PUBLIC_BUILD_REVISION,
      version: config.version,
      versionCode: config.versionCode,
      package: packageName,
      ...verified,
      apkSha256,
      embeddedJsBundle: true,
      launcherResourcesPresent: true,
      signing: 'existing-private-key-injected-from-github-secrets',
      physicalInstallVerified: false,
    };
    await writeFile(join(output, 'build-info.json'), JSON.stringify(info, null, 2) + '\n');
    console.log('Verified signed standalone APK (physical installation remains unverified).');
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

await main();

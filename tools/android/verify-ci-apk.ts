import { join } from 'node:path';
import type { readAndroidBuildConfig } from '../deployment/build-config.ts';
import { verifyLauncherResources } from './verify-launcher-resources.ts';

export const packageName = 'dk.pathmark.app';

type Capture = (command: string, args: string[]) => string;

export function verifyCiApk(
  apk: string,
  tools: string,
  {
    expectedCertificate,
    architectures,
    version,
    versionCode,
  }: ReturnType<typeof readAndroidBuildConfig>,
  run: Capture,
) {
  const signature = run(join(tools, 'apksigner'), ['verify', '--verbose', '--print-certs', apk]);
  const digest = signature
    .match(/certificate SHA-256 digest:\s*([a-f0-9]{64})/i)?.[1]
    ?.toLowerCase();
  if (digest !== expectedCertificate)
    throw new Error('APK signature does not match the expected existing certificate.');
  const entries = run('unzip', ['-Z1', apk]).split(/\r?\n/);
  if (!entries.includes('assets/index.android.bundle'))
    throw new Error('Standalone JavaScript bundle is missing.');
  const aapt2 = join(tools, 'aapt2');
  // R8 rewrites APK res/ paths; only inspect the logical names in the compiled table.
  const resources = run(aapt2, ['dump', 'resources', '--no-values', apk]);
  verifyLauncherResources(resources, packageName);
  const actualAbis = [
    ...new Set(entries.flatMap((name) => name.match(/^lib\/([^/]+)\//)?.[1] ?? [])),
  ].sort();
  if (actualAbis.join(',') !== architectures.split(',').sort().join(','))
    throw new Error('APK ABI selection does not match configuration.');
  const badging = run(aapt2, ['dump', 'badging', apk]);
  if (
    !badging.includes(`name='${packageName}'`) ||
    !badging.includes(`versionCode='${versionCode}'`) ||
    !badging.includes(`versionName='${version}'`) ||
    badging.includes('application-debuggable')
  )
    throw new Error('APK identity/version/release verification failed.');
  for (const permission of [
    'ACCESS_FINE_LOCATION',
    'FOREGROUND_SERVICE',
    'FOREGROUND_SERVICE_LOCATION',
    'RECEIVE_BOOT_COMPLETED',
    'POST_NOTIFICATIONS',
  ])
    if (!badging.includes(`uses-permission: name='android.permission.${permission}'`))
      throw new Error(`Missing required permission: ${permission}.`);
  for (const permission of [
    'ACCESS_BACKGROUND_LOCATION',
    'READ_EXTERNAL_STORAGE',
    'WRITE_EXTERNAL_STORAGE',
    'SYSTEM_ALERT_WINDOW',
  ])
    if (badging.includes(`uses-permission: name='android.permission.${permission}'`))
      throw new Error(`Unexpected permission: ${permission}.`);
  return { certificateSha256: digest, architectures: actualAbis };
}

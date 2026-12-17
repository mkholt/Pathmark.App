import { mobileVersion } from './build-config.cjs';

export function readServerBuildConfig(env: NodeJS.ProcessEnv) {
  const googleClientId = env.GOOGLE_WEB_CLIENT_ID;
  if (!googleClientId || !/^[a-zA-Z0-9-]+\.apps\.googleusercontent\.com$/.test(googleClientId))
    throw new Error('Set GOOGLE_WEB_CLIENT_ID to the public Google Web OAuth client ID.');
  return { googleClientId };
}

export function readAndroidBuildConfig(env: NodeJS.ProcessEnv) {
  if (!env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim())
    throw new Error('Set EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID.');
  if (!env.EXPO_PUBLIC_BUILD_REVISION?.trim()) throw new Error('Set EXPO_PUBLIC_BUILD_REVISION.');
  const version = mobileVersion(env);
  const expectedCertificate = env.PATHMARK_ANDROID_CERTIFICATE_SHA256?.replaceAll(
    ':',
    '',
  ).toLowerCase();
  if (!expectedCertificate || !/^[a-f0-9]{64}$/.test(expectedCertificate))
    throw new Error(
      'Set PATHMARK_ANDROID_CERTIFICATE_SHA256 to the expected signing certificate SHA-256 (64 hex digits, colons allowed).',
    );
  const architectures = env.PATHMARK_ANDROID_ARCHITECTURES || 'arm64-v8a';
  const abis = architectures.split(',');
  const supportedAbis = ['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86'];
  if (new Set(abis).size !== abis.length || abis.some((abi) => !supportedAbis.includes(abi)))
    throw new Error(
      'PATHMARK_ANDROID_ARCHITECTURES must list supported ABIs separated by commas, without spaces or duplicates.',
    );
  return { expectedCertificate, architectures, ...version };
}

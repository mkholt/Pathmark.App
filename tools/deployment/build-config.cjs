// Expo app.config.js is loaded as CommonJS; keep only the version rules it shares with CI here.
const { version: mobilePackageVersion } = require('../../apps/mobile/package.json');

function mobileVersion(env) {
  const version = env.PATHMARK_APP_VERSION || mobilePackageVersion;
  const code = env.PATHMARK_ANDROID_VERSION_CODE || '12';
  if (!/^\d+\.\d+\.\d+$/.test(version))
    throw new Error('PATHMARK_APP_VERSION must be a numeric major.minor.patch version.');
  if (!/^[1-9]\d*$/.test(code) || Number(code) > 2100000000)
    throw new Error('PATHMARK_ANDROID_VERSION_CODE must be an integer from 1 to 2100000000.');
  return { version, versionCode: Number(code) };
}
module.exports = { mobileVersion };

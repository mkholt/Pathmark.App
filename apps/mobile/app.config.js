const path = require('node:path');
const { brand } = require('../../packages/brand/index.ts');
const { mobileVersion } = require('../../tools/deployment/build-config.cjs');
module.exports = ({ config }) => ({
  ...config,
  name: 'Pathmark',
  primaryColor: brand.ink,
  icon: path.resolve(__dirname, '../../packages/brand/app-icons/app-icon.png'),
  slug: 'pathmark',
  version: mobileVersion(process.env).version,
  orientation: 'portrait',
  scheme: 'pathmark',
  experiments: { typedRoutes: true, reactCompiler: true },
  android: {
    package: 'dk.pathmark.app',
    adaptiveIcon: {
      foregroundImage: path.resolve(__dirname, '../../packages/brand/app-icons/adaptive-icon.png'),
      monochromeImage: path.resolve(
        __dirname,
        '../../packages/brand/app-icons/monochrome-icon.png',
      ),
      backgroundColor: brand.ink,
    },
    versionCode: mobileVersion(process.env).versionCode,
    allowBackup: false,
    permissions: [
      'ACCESS_COARSE_LOCATION',
      'ACCESS_FINE_LOCATION',
      'FOREGROUND_SERVICE',
      'FOREGROUND_SERVICE_LOCATION',
      'POST_NOTIFICATIONS',
      // Expo TaskManager schedules persisted Android jobs, which require this permission.
      'RECEIVE_BOOT_COMPLETED',
    ],
    blockedPermissions: [
      'android.permission.ACCESS_BACKGROUND_LOCATION',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.SYSTEM_ALERT_WINDOW',
    ],
  },
  plugins: [
    'expo-router',
    'expo-image',
    'expo-sqlite',
    'expo-splash-screen',
    'expo-dev-client',
    [
      'expo-notifications',
      { icon: path.resolve(__dirname, '../../packages/brand/app-icons/monochrome-icon.png') },
    ],
    '@maplibre/maplibre-react-native',
    '@react-native-google-signin/google-signin',
    [
      'expo-location',
      { isAndroidBackgroundLocationEnabled: false, isAndroidForegroundServiceEnabled: true },
    ],
    [
      'expo-build-properties',
      {
        android: {
          cmakeVersion: '3.31.6',
        },
      },
    ],
    './plugins/with-release-signing',
  ],
});

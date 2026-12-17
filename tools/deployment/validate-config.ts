import { readAndroidBuildConfig, readServerBuildConfig } from './build-config.ts';

const target = process.argv[2];
if (target === 'server') readServerBuildConfig(process.env);
else if (target === 'android') readAndroidBuildConfig(process.env);
else throw new Error('Unknown build target.');
console.log('Build configuration is valid (values are not printed).');

const fs = require('node:fs');
const path = require('node:path');
const { withAppBuildGradle } = require('expo/config-plugins');
module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (config) => {
    if (config.modResults.language !== 'groovy')
      throw new Error('Pathmark signing plugin requires the Expo Groovy template');
    if (!config.modResults.contents.includes('// PATHMARK RELEASE SIGNING')) {
      config.modResults.contents +=
        '\n' + fs.readFileSync(path.join(__dirname, 'release-signing.gradle'), 'utf8');
    }
    return config;
  });
};

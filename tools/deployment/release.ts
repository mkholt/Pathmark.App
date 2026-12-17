import { execFile, spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { assertSystemdSetupHost, installService } from './systemd.ts';
import { servicePaths } from './systemd-units.ts';
import { ConfigError, errorCode } from './host-errors.ts';
import { readOsmImportRegion, regionalSnapshotSettings } from './regional-snapshot-config.ts';
import {
  databasePath,
  hostPath,
  hostSite,
  readConfig,
  requestHostSite,
  setupConfig,
  siteEnvironment,
  type HostSiteRequest,
} from './host-config.ts';

const release = fileURLToPath(new URL('.', import.meta.url));
const { config: defaultConfig, database: defaultDatabase } = servicePaths;
const exec = promisify(execFile);
const optionalSettings = ['HOST', 'PORT', 'BOOTSTRAP_ADMIN_SUBJECT'];
const help = `Pathmark server release
  sudo /usr/bin/node release.mjs setup --systemd
  node release.mjs setup [--config FILE] [--database FILE]
  node release.mjs start [--config FILE]
  node release.mjs check-config [--config FILE]
  node release.mjs refresh-osm [--config FILE] [--index-only]

Host settings: ${defaultConfig} (or an absolute --config path).
Setup prompts for the public HTTPS origin, operator name, contact email and required Geofabrik region.
For unattended use pass --web-origin, --operator-name, --contact-email and --osm-import-region.
Standalone setup also prompts for the database path, or accepts --database.
Setup fills missing settings and keeps existing values. Edit the host file to change a saved setting.
Use --systemd with setup to install the Linux service with the default host paths.
Systemd setup also installs and enables the nightly regional refresh timer.`;

async function bundledGoogleClient() {
  const { googleClientId } = JSON.parse(
    await readFile(join(release, 'release-config.json'), 'utf8'),
  );
  if (typeof googleClientId !== 'string' || !googleClientId)
    throw new ConfigError(
      'This archive is missing its public Google client ID. Rebuild the release.',
    );
  return googleClientId;
}

async function snapshotSettings(value: string | undefined) {
  let region: string;
  try {
    region = readOsmImportRegion(value);
  } catch (error) {
    throw new ConfigError(error instanceof Error ? error.message : 'Invalid OSM import region.');
  }
  const snapshot = regionalSnapshotSettings(region);
  snapshot.path = await hostPath(release, snapshot.path, 'Regional snapshot path');
  return snapshot;
}

async function refreshSnapshot(region: string | undefined, indexOnly: boolean) {
  const snapshot = await snapshotSettings(region);
  const result = spawnSync(
    '/bin/sh',
    [
      join(release, 'refresh-osm-snapshot.sh'),
      snapshot.path,
      ...(indexOnly ? ['--index-only'] : []),
    ],
    {
      env: {
        ...process.env,
        PATHMARK_SNAPSHOT_NODE: process.env.PATHMARK_SNAPSHOT_NODE ?? process.execPath,
        OSM_IMPORT_SNAPSHOT_URL: snapshot.url,
      },
      stdio: 'inherit',
    },
  );
  if (result.status !== 0)
    throw new ConfigError('Regional OSM refresh did not complete. Check the refresh output.');
}

async function runHostCommand(command: string, ...args: string[]) {
  try {
    await exec(command, args);
  } catch {
    throw new ConfigError(
      `Could not run ${command} ${args.join(' ')}. Check systemd and the service journal.`,
    );
  }
}

async function userExists() {
  try {
    await exec('id', ['-u', 'pathmark']);
    return true;
  } catch (error) {
    if (errorCode(error) !== 1) throw error;
    return false;
  }
}

async function startupSettings(config: NodeJS.ProcessEnv | null, configPath?: string) {
  if (!config)
    throw new ConfigError('Host configuration is missing. Run node release.mjs setup first.');
  // The system manager has already read the private file. Its service user cannot open it.
  const database = configPath
    ? await databasePath(release, config.DATABASE_PATH, configPath)
    : await hostPath(release, config.DATABASE_PATH, 'DATABASE_PATH');
  if (!configPath && (database !== defaultDatabase || (config.HOST ?? '127.0.0.1') !== '127.0.0.1'))
    throw new ConfigError(
      'The systemd service requires its default database path and loopback listener.',
    );
  const site = hostSite(config);
  return {
    database,
    site,
    googleClientId: await bundledGoogleClient(),
    snapshot: await snapshotSettings(site.region),
  };
}

async function launch(config: NodeJS.ProcessEnv | null, configPath?: string) {
  const { database, site, googleClientId, snapshot } = await startupSettings(config, configPath);
  process.env.OSM_IMPORT_SNAPSHOT_PATH = snapshot.path;
  process.env.OSM_IMPORT_SNAPSHOT_URL = snapshot.url;
  for (const key of optionalSettings)
    if (config && Object.hasOwn(config, key)) process.env[key] = config[key];
  Object.assign(process.env, {
    NODE_ENV: 'production',
    ...siteEnvironment(site),
    GOOGLE_CLIENT_ID: googleClientId,
    DATABASE_PATH: database,
  });
  delete process.env.WEB_DIST_PATH;
  await import(new URL('./apps/api/src/main.mjs', import.meta.url).href);
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      'web-origin': { type: 'string' },
      'operator-name': { type: 'string' },
      'contact-email': { type: 'string' },
      'osm-import-region': { type: 'string' },
      config: { type: 'string' },
      database: { type: 'string' },
      systemd: { type: 'boolean' },
      // Accept the former opt-in flag so existing setup scripts still work.
      'osm-snapshot': { type: 'boolean' },
      'index-only': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [command] = positionals;
  if (values.help || !command) {
    console.log(help);
    return;
  }
  if (
    positionals.length !== 1 ||
    !['setup', 'start', 'refresh-osm', 'check-config'].includes(command) ||
    (command !== 'setup' &&
      (values.database !== undefined ||
        values['web-origin'] !== undefined ||
        values['operator-name'] !== undefined ||
        values['contact-email'] !== undefined ||
        values['osm-import-region'] !== undefined)) ||
    (command === 'check-config' && values.systemd)
  ) {
    throw new ConfigError('Invalid command. Run node release.mjs --help.');
  }
  if (values.systemd && (values.config !== undefined || values.database !== undefined)) {
    throw new ConfigError('--systemd uses the default configuration and database paths.');
  }
  if (values['osm-snapshot'] && (!values.systemd || command !== 'setup')) {
    throw new ConfigError('--osm-snapshot requires setup --systemd.');
  }

  if (values['index-only'] && command !== 'refresh-osm')
    throw new ConfigError('--index-only requires refresh-osm.');
  if (command === 'refresh-osm') {
    const config = values.systemd
      ? process.env
      : await readConfig(await hostPath(release, values.config ?? defaultConfig, '--config'));
    await refreshSnapshot(config?.OSM_IMPORT_REGION, values['index-only'] ?? false);
    return;
  }

  const requestSite: HostSiteRequest = (existing) =>
    requestHostSite(
      {
        origin: values['web-origin'],
        operator: values['operator-name'],
        email: values['contact-email'],
        region: values['osm-import-region'],
      },
      existing,
    );
  if (values.systemd && command === 'setup') {
    const uid = process.geteuid?.();
    assertSystemdSetupHost({
      platform: process.platform,
      uid,
      nodeVersion: process.versions.node,
    });
    if (uid === undefined) throw new ConfigError('Run systemd setup with sudo.');
    await bundledGoogleClient();
    await installService({
      release,
      node: process.execPath,
      run: runHostCommand,
      userExists,
      uid,
      requestSite,
      resolveSnapshot: async (site) => (await snapshotSettings(site.region)).path,
    });
    console.log(
      'Pathmark service and nightly OSM refresh timer enabled. Check /health and systemctl status pathmark-osm-snapshot.timer.',
    );
    return;
  }
  if (values.systemd && command !== 'setup') {
    await launch(process.env);
    return;
  }

  const configPath = await hostPath(release, values.config ?? defaultConfig, '--config');
  const config = await readConfig(configPath);
  if (command === 'setup')
    await setupConfig(release, configPath, config, requestSite, values.database);
  else if (command === 'check-config') {
    await startupSettings(config, configPath);
    console.log('Pathmark host configuration is valid.');
  } else await launch(config, configPath);
}

try {
  await main();
} catch (error) {
  const code = errorCode(error);
  const hint = typeof code === 'string' && /^[A-Z_]+$/.test(code) ? ` (${code})` : '';
  console.error(
    error instanceof ConfigError ? error.message : `Pathmark release command failed${hint}.`,
  );
  process.exitCode = 1;
}

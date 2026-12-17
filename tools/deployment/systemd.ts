import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseEnv } from 'node:util';

import {
  addMissingSiteSettings,
  configLines,
  siteEnvironment,
  type HostSite,
  type HostSiteRequest,
} from './host-config.ts';
import { ConfigError, missingEntry } from './host-errors.ts';
import {
  servicePaths,
  snapshotToolPath,
  snapshotUnitName,
  snapshotUnitTexts,
  unitText,
} from './systemd-units.ts';
import { roadIndexPath } from '../../apps/api/src/osm-road-index.ts';
import type { ServicePaths } from './systemd-units.ts';

type RunCommand = (command: string, ...args: string[]) => Promise<void>;

type SnapshotOptions = {
  paths: ServicePaths;
  release: string;
  node: string;
  uid: number;
};

type InstallOptions = {
  release: string;
  node: string;
  run: RunCommand;
  userExists: () => Promise<boolean>;
  uid: number;
  resolveSnapshot: (site: HostSite) => Promise<string>;
  requestSite: HostSiteRequest;
  paths?: ServicePaths;
};

export const supportedNodeMajors = [24, 26];
const supportedNodeLabel = `Node ${supportedNodeMajors.join(' or ')}`;

export function assertSystemdSetupHost({
  platform,
  uid,
  nodeVersion,
}: {
  platform: string;
  uid?: number;
  nodeVersion: string;
}) {
  if (platform !== 'linux') throw new ConfigError('Systemd setup requires a Linux systemd host.');
  if (uid !== 0) throw new ConfigError('Run systemd setup with sudo.');
  if (!supportedNodeMajors.some((major) => nodeVersion.startsWith(`${major}.`)))
    throw new ConfigError(
      `Systemd setup requires system-wide ${supportedNodeLabel}; found Node ${nodeVersion}.`,
    );
}

async function entry(path: string) {
  return lstat(path).catch(missingEntry);
}

async function planSnapshotUnits({ paths, release, node, uid }: SnapshotOptions) {
  for (const file of ['refresh-osm-snapshot.sh', 'build-osm-road-index.mjs'])
    if (!(await entry(join(release, file)))?.isFile())
      throw new ConfigError(
        'Install a release that includes the road index builder before enabling the timer.',
      );
  const units = snapshotUnitTexts(paths, node);
  const missing: { path: string; text: string }[] = [];
  for (const [name, text] of Object.entries(units)) {
    const path = join(dirname(paths.unit), name);
    const existing = await entry(path);
    if (!existing) missing.push({ path, text });
    else if (
      !existing.isFile() ||
      existing.uid !== uid ||
      existing.mode & 0o022 ||
      (await readFile(path, 'utf8')) !== text
    )
      throw new ConfigError('An existing snapshot unit is custom or insecure and was not changed.');
  }
  return missing;
}

async function assertSnapshotTools(run: RunCommand) {
  const missing: string[] = [];
  for (const [command, packageHint] of [
    ['curl', 'curl'],
    ['osmium', 'osmium (osmium-tool)'],
    ['flock', 'flock (util-linux)'],
  ]) {
    try {
      await run(
        '/usr/bin/env',
        `PATH=${snapshotToolPath}`,
        '/bin/sh',
        '-c',
        'tool=$(command -v "$1") && [ -f "$tool" ] && [ -x "$tool" ]',
        'pathmark-preflight',
        command,
      );
    } catch {
      missing.push(packageHint);
    }
  }
  if (missing.length)
    throw new ConfigError(
      `Missing required OSM refresh tools: ${missing.join(', ')}. Install them and run setup again.`,
    );
}

async function planServiceUnit(paths: ServicePaths, node: string, uid: number) {
  let unit = unitText(paths, node);
  let configuredNode = node;
  const existingUnit = await entry(paths.unit);
  let previous: string | undefined;
  if (existingUnit) {
    if (!existingUnit.isFile() || existingUnit.uid !== uid || existingUnit.mode & 0o022)
      throw new ConfigError('Existing service unit was not changed. Review it manually.');
    previous = await readFile(paths.unit, 'utf8');
    // Upgrade only the exact unit from the original manual guide; preserve custom units.
    const previousNode = /^ExecStart=(\/[\w./+-]+) /m.exec(previous)?.[1];
    if (
      !previousNode ||
      (previous !== unitText(paths, previousNode) &&
        previous !== unitText(paths, previousNode, true))
    )
      throw new ConfigError(
        'Custom service unit was not changed. See the guide for the launcher settings.',
      );
    // Keep the Node binary already selected by the host operator.
    configuredNode = previousNode;
    unit = unitText(paths, previousNode);
  }

  return { previous, unit, node: configuredNode };
}

async function writeServiceUnit(
  path: string,
  { previous, unit }: Awaited<ReturnType<typeof planServiceUnit>>,
) {
  if (previous === undefined) await writeFile(path, unit, { mode: 0o644, flag: 'wx' });
  else if (previous !== unit) {
    const staging = await mkdtemp(join(dirname(path), '.pathmark-'));
    try {
      const replacement = join(staging, 'pathmark.service');
      await writeFile(replacement, unit, { mode: 0o644, flag: 'wx' });
      await rename(replacement, path);
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }
}

export async function installService({
  release,
  node,
  run,
  userExists,
  uid,
  resolveSnapshot,
  requestSite,
  paths = servicePaths,
}: InstallOptions) {
  release = await realpath(release);
  if (dirname(release) !== paths.releases)
    throw new ConfigError('Extract the archive into a new directory under /opt/pathmark/releases.');
  if (!/^\/[\w./+-]+$/.test(node) || /^\/(?:root|home|run\/user)(?:\/|$)/.test(node))
    throw new ConfigError(`Run setup with a system-wide ${supportedNodeLabel} executable.`);
  const configDir = dirname(paths.config);
  const directory = await entry(configDir);
  const file = await entry(paths.config);
  if (
    (directory && (!directory.isDirectory() || directory.uid !== uid || directory.mode & 0o022)) ||
    (file && (!file.isFile() || file.uid !== uid || file.mode & 0o077))
  )
    throw new ConfigError(
      'For systemd, use a root-owned /etc/pathmark directory and a root-owned mode 600 server.env.',
    );
  const config = file ? parseEnv(await readFile(paths.config, 'utf8')) : null;
  if (config && config.DATABASE_PATH !== paths.database)
    throw new ConfigError(
      'This unit requires the default database path. Existing configuration was not changed.',
    );
  if (config && config.HOST !== undefined && config.HOST !== '127.0.0.1')
    throw new ConfigError(
      'The systemd service must listen on 127.0.0.1. Existing configuration was not changed.',
    );

  if (
    config?.PORT !== undefined &&
    (!/^\d+$/.test(config.PORT) || Number(config.PORT) < 1 || Number(config.PORT) > 65535)
  )
    throw new ConfigError(
      'PORT must be between 1 and 65535. Existing configuration was not changed.',
    );
  const state = await entry(dirname(paths.database));
  const database = await entry(paths.database);
  if ((state && !state.isDirectory()) || (database && !database.isFile()))
    throw new ConfigError(
      'Use a regular SQLite file in the standard state directory. No data was changed.',
    );

  const current = await entry(paths.current);
  if (current && (!current.isSymbolicLink() || (await realpath(paths.current)) !== release))
    throw new ConfigError(
      'Current release was not changed. Stop Pathmark, back up its database, and switch the current symlink before updating.',
    );
  const serviceUnit = await planServiceUnit(paths, node, uid);
  const snapshotUnits = await planSnapshotUnits({
    paths,
    release,
    node: serviceUnit.node,
    uid,
  });
  await assertSnapshotTools(run);
  const site = await requestSite(config ?? undefined);
  const osmSnapshotPath = await resolveSnapshot(site);
  const initialConfig = config
    ? undefined
    : configLines({
        DATABASE_PATH: paths.database,
        HOST: '127.0.0.1',
        PORT: '7240',
        ...siteEnvironment(site),
      });
  await run('systemctl', 'show', '--property=Version', '--value');
  if (!(await userExists()))
    await run(
      'useradd',
      '--system',
      '--user-group',
      '--no-create-home',
      '--shell',
      '/usr/sbin/nologin',
      'pathmark',
    );
  if (initialConfig !== undefined) {
    await mkdir(configDir, { recursive: true, mode: 0o700 });
    await writeFile(paths.config, initialConfig, {
      mode: 0o600,
      flag: 'wx',
    });
  }
  if (config) await addMissingSiteSettings(paths.config, config, site);
  if (!current) await symlink(release, paths.current);
  await writeServiceUnit(paths.unit, serviceUnit);
  for (const { path, text } of snapshotUnits)
    await writeFile(path, text, { mode: 0o644, flag: 'wx' });
  await run('systemctl', 'daemon-reload');
  await run('systemctl', 'enable', '--now', 'pathmark.service');
  await run('systemctl', 'enable', '--now', `${snapshotUnitName}.timer`);
  if (!(await entry(roadIndexPath(osmSnapshotPath))))
    await run('systemctl', 'start', '--no-block', `${snapshotUnitName}.service`);
}

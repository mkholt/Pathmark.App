import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseEnv } from 'node:util';
import { ConfigError, errorCode, missingEntry } from './host-errors.ts';
import { servicePaths } from './systemd-units.ts';
import { readOsmImportRegion } from './regional-snapshot-config.ts';
import { readPublicSite, type PublicSite } from '../../apps/api/src/public-site-config.ts';

const defaultDatabase = servicePaths.database;

function within(parent: string, child: string) {
  const path = relative(parent, child);
  return !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`);
}

// Resolve symlinked ancestors even when setup has not created the final directory yet.
async function physicalPath(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error;
    const entry = await lstat(path).catch(missingEntry);
    if (entry?.isSymbolicLink()) throw new ConfigError('A host path points to a broken symlink.');
    return join(await physicalPath(dirname(path)), basename(path));
  }
}

export async function hostPath(release: string, value: string | undefined, label: string) {
  if (!value || !isAbsolute(value) || value.trim() !== value || /[\r\n\0]/.test(value))
    throw new ConfigError(`${label} must be an absolute file path.`);
  const path = resolve(value);
  const canonical = await physicalPath(path);
  const parent = dirname(resolve(release));
  const releaseRoots = [release, servicePaths.releases];
  if (basename(parent) === 'releases') releaseRoots.push(parent);
  for (const root of releaseRoots) {
    if (within(root, path) || within(await physicalPath(root), canonical))
      throw new ConfigError(`${label} must be outside the release directories.`);
  }
  const entry = await stat(path).catch(missingEntry);
  if (entry && !entry.isFile()) throw new ConfigError(`${label} must name a regular file.`);
  return path;
}

export async function readConfig(path: string) {
  const info = await stat(path).catch(missingEntry);
  if (!info) return null;
  if (process.platform !== 'win32' && (info.mode & 0o077) !== 0)
    throw new ConfigError('Host configuration must be private. Set its mode to 600.');
  return parseEnv(await readFile(path, 'utf8'));
}

export async function databasePath(release: string, value: string | undefined, configPath: string) {
  const database = await hostPath(release, value, 'DATABASE_PATH');
  if ((await physicalPath(database)) === (await physicalPath(configPath)))
    throw new ConfigError('The database and host configuration must be separate files.');
  return database;
}

export type HostSite = PublicSite & { region: string };

export function hostSite(env: Record<string, string | undefined>) {
  try {
    return { ...readPublicSite(env), region: readOsmImportRegion(env.OSM_IMPORT_REGION) };
  } catch (error) {
    throw new ConfigError(error instanceof Error ? error.message : 'Invalid public site settings.');
  }
}

export function siteEnvironment(site: HostSite) {
  return {
    WEB_ORIGIN: site.origin,
    OPERATOR_NAME: site.operator,
    CONTACT_EMAIL: site.email,
    OSM_IMPORT_REGION: site.region,
  };
}

export type HostSiteRequest = (existing?: NodeJS.ProcessEnv) => Promise<HostSite>;

export async function addMissingSiteSettings(
  path: string,
  previous: NodeJS.ProcessEnv,
  site: HostSite,
) {
  const contents = await readFile(path, 'utf8');
  const current = parseEnv(contents);
  const changes: Record<string, string> = {};
  for (const [key, value] of Object.entries(siteEnvironment(site))) {
    if (current[key] !== previous[key])
      throw new ConfigError('Host settings changed during setup. Try again.');
    if (!current[key]?.trim()) changes[key] = value;
  }
  if (Object.keys(changes).length === 0) return false;
  if (!(await lstat(path)).isFile())
    throw new ConfigError('Use a regular host configuration file before adding settings.');
  const staging = await mkdtemp(join(dirname(path), '.site-settings-'));
  const replacement = join(staging, 'server.env');
  try {
    await writeFile(
      replacement,
      contents + (contents.endsWith('\n') ? '' : '\n') + configLines(changes),
      { flag: 'wx', mode: 0o600 },
    );
    if ((await readFile(path, 'utf8')) !== contents)
      throw new ConfigError('Host settings changed during setup. Try again.');
    await rename(replacement, path);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  return true;
}

export function configLines(env: Record<string, string>) {
  return Object.entries(env)
    .map(([key, value]) => {
      // Use the subset of quoting supported by both Node's parseEnv and systemd EnvironmentFile.
      const quote = ['"', "'"].find(
        (quote) => !value.includes(quote) && (quote === "'" || !value.includes('\\')),
      );
      if (!quote)
        throw new ConfigError(`Choose a value for ${key} without conflicting quotation marks.`);
      return `${key}=${quote}${value}${quote}\n`;
    })
    .join('');
}

export async function requestHostSite(
  values: {
    origin?: string;
    operator?: string;
    email?: string;
    region?: string;
  },
  existing: NodeJS.ProcessEnv = {},
): Promise<HostSite> {
  let origin = existing.WEB_ORIGIN?.trim() ? existing.WEB_ORIGIN : values.origin;
  let operator = existing.OPERATOR_NAME?.trim() || values.operator;
  let email = existing.CONTACT_EMAIL?.trim() || values.email;
  let region = existing.OSM_IMPORT_REGION?.trim() ? existing.OSM_IMPORT_REGION : values.region;
  if (
    (origin === undefined ||
      operator === undefined ||
      email === undefined ||
      region === undefined) &&
    process.stdin.isTTY
  ) {
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    try {
      origin ??= (await prompt.question('Public HTTPS origin: ')).trim();
      operator ??= await prompt.question('Public operator name: ');
      email ??= await prompt.question('Public contact email: ');
      region ??= (await prompt.question('Geofabrik region, e.g. continent/region: ')).trim();
    } finally {
      prompt.close();
    }
  }
  if (origin === undefined || operator === undefined || email === undefined || region === undefined)
    throw new ConfigError(
      'Pass --web-origin, --operator-name, --contact-email and --osm-import-region when running setup without a terminal.',
    );
  return hostSite({
    WEB_ORIGIN: origin,
    OPERATOR_NAME: operator,
    CONTACT_EMAIL: email,
    OSM_IMPORT_REGION: region,
  });
}

export async function setupConfig(
  release: string,
  configPath: string,
  existing: NodeJS.ProcessEnv | null,
  requestSite: HostSiteRequest,
  requestedDatabase?: string,
) {
  if (existing) {
    const database = await databasePath(release, existing.DATABASE_PATH, configPath);
    if (
      requestedDatabase &&
      (await hostPath(release, requestedDatabase, '--database')) !== database
    )
      throw new ConfigError(
        'Host configuration already uses a different database. It was not changed.',
      );
    const saved = await addMissingSiteSettings(configPath, existing, await requestSite(existing));
    console.log(
      saved
        ? 'Missing host settings were added.'
        : 'Existing host configuration is valid and was not changed.',
    );
    return;
  }
  let value = requestedDatabase;
  if (value === undefined) {
    if (!process.stdin.isTTY)
      throw new ConfigError('Pass --database when running setup without a terminal.');
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    try {
      value =
        (await prompt.question(`Persistent SQLite file [${defaultDatabase}]: `)).trim() ||
        defaultDatabase;
    } finally {
      prompt.close();
    }
  }
  const database = await databasePath(release, value, configPath);
  const contents = configLines({
    DATABASE_PATH: database,
    ...siteEnvironment(await requestSite()),
  });
  await mkdir(dirname(database), { recursive: true, mode: 0o700 });
  await mkdir(dirname(configPath), { recursive: true, mode: 0o700 });
  await writeFile(configPath, contents, {
    flag: 'wx',
    mode: 0o600,
  });
  console.log('Host configuration created. Run the start command to launch Pathmark.');
}

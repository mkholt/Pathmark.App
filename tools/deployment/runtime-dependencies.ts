import { cp, mkdir, readFile, realpath, symlink } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { createRequire } from 'node:module';

type PackageMetadata = {
  name?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
};

async function readPackage(directory: string) {
  return JSON.parse(await readFile(join(directory, 'package.json'), 'utf8')) as PackageMetadata;
}

async function findPackage(name: string, from: string) {
  const require = createRequire(join(from, 'package.json'));
  try {
    return dirname(require.resolve(`${name}/package.json`));
  } catch {
    // Package exports may hide metadata. Start at the resolved entry point instead.
  }
  let directory = dirname(require.resolve(name));
  for (;;) {
    try {
      if ((await readPackage(directory)).name) return directory;
    } catch {
      // Entry points may be nested under dist/ or other subdirectories.
    }
    const parent = dirname(directory);
    if (parent === directory) throw new Error(`Cannot find dependency metadata: ${name}`);
    directory = parent;
  }
}

function packageDependencies(meta: PackageMetadata) {
  const dependencies: { name: string; optional: boolean }[] = [];
  for (const name of Object.keys(meta.dependencies ?? {})) {
    dependencies.push({ name, optional: Boolean(meta.optionalDependencies?.[name]) });
  }
  for (const name of Object.keys(meta.optionalDependencies ?? {})) {
    if (!meta.dependencies?.[name]) dependencies.push({ name, optional: true });
  }
  for (const name of Object.keys(meta.peerDependencies ?? {})) {
    if (!meta.dependencies?.[name] && !meta.optionalDependencies?.[name]) {
      dependencies.push({ name, optional: Boolean(meta.peerDependenciesMeta?.[name]?.optional) });
    }
  }
  return dependencies;
}

async function linkPackage(target: string, path: string) {
  const parent = dirname(path);
  await mkdir(parent, { recursive: true });
  // Linux tar archives are relocatable. Local Windows builds use junctions.
  if (process.platform === 'win32') await symlink(target, path, 'junction');
  else await symlink(relative(parent, target), path, 'dir');
}

// Preserve installed versions and cycles. Do not invoke an installer or resolve new versions.
export async function copyRuntimeDependencies(
  apiDirectory: string,
  destination: string,
  dependencies: readonly string[],
) {
  const copied = new Map<string, string>();

  async function link(name: string, from: string, modules: string, optional = false) {
    let source: string;
    try {
      source = await realpath(await findPackage(name, from));
    } catch (error) {
      if (optional) return;
      throw error;
    }
    if (name.startsWith('@pathmark/')) {
      throw new Error('Workspace dependencies must be compiled, not copied.');
    }

    let target = copied.get(source);
    if (!target) {
      target = join(destination, '.runtime', String(copied.size));
      // Register before walking the children, so cyclic imports link to this same copy.
      copied.set(source, target);
      await cp(source, target, {
        recursive: true,
        dereference: true,
        filter: (path) => {
          const name = basename(path);
          return name !== 'node_modules' && !/^\.env(?:\.|$)/.test(name);
        },
      });
      const childModules = join(target, 'node_modules');
      for (const dependency of packageDependencies(await readPackage(source))) {
        await link(dependency.name, source, childModules, dependency.optional);
      }
    }
    await linkPackage(target, join(modules, name));
  }

  for (const name of dependencies) await link(name, apiDirectory, destination);
  return copied.size;
}

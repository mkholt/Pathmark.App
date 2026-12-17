// AAPT2 prints the package once, then unqualified type/name pairs for its entries.
export function verifyLauncherResources(dump: string, packageName: string): void {
  const mipmaps = new Set<string>();
  let currentPackage: string | undefined;
  for (const line of dump.split(/\r?\n/)) {
    const header = /^\s*Package name=(\S+)/.exec(line);
    if (header) currentPackage = header[1];
    if (currentPackage !== packageName) continue;
    const entry = /^\s*resource 0x[\da-f]{8} mipmap\/(\w+)(?:\s|$)/i.exec(line);
    if (entry) mipmaps.add(entry[1]);
  }
  for (const icon of [
    'ic_launcher',
    'ic_launcher_round',
    'ic_launcher_foreground',
    'ic_launcher_monochrome',
  ])
    if (!mipmaps.has(icon)) throw new Error('APK launcher resource is missing: ' + icon);
}

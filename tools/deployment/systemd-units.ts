export const servicePaths = {
  releases: '/opt/pathmark/releases',
  current: '/opt/pathmark/current',
  config: '/etc/pathmark/server.env',
  database: '/var/lib/pathmark/pathmark.sqlite',
  unit: '/etc/systemd/system/pathmark.service',
};

export type ServicePaths = typeof servicePaths;

export function unitText({ current, config }: ServicePaths, node: string, legacy = false) {
  const exec = legacy ? 'apps/api/src/main.mjs' : 'release.mjs start --systemd';
  return `[Unit]
Description=Pathmark server
After=network.target

[Service]
Type=exec
User=pathmark
Group=pathmark
WorkingDirectory=${current}
EnvironmentFile=${config}
ExecStart=${node} ${current}/${exec}
Restart=on-failure
RestartSec=5s
StateDirectory=pathmark
StateDirectoryMode=0700
UMask=0077
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ProtectHome=yes

[Install]
WantedBy=multi-user.target
`;
}

export const snapshotUnitName = 'pathmark-osm-snapshot';
export const snapshotToolPath = '/usr/local/bin:/usr/bin:/bin';
export function snapshotUnitTexts(paths: ServicePaths, node: string) {
  return {
    [`${snapshotUnitName}.service`]: `[Unit]
Description=Refresh the Pathmark regional OpenStreetMap snapshot
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
User=pathmark
Group=pathmark
Environment=PATH=${snapshotToolPath}
EnvironmentFile=${paths.config}
ExecStart=${node} ${paths.current}/release.mjs refresh-osm --systemd
TimeoutStartSec=20min
StateDirectory=pathmark
StateDirectoryMode=0700
UMask=0077
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ProtectHome=yes
`,
    [`${snapshotUnitName}.timer`]: `[Unit]
Description=Nightly Pathmark regional OpenStreetMap snapshot refresh

[Timer]
OnCalendar=*-*-* 03:25:00 UTC
Persistent=true

[Install]
WantedBy=timers.target
`,
  };
}

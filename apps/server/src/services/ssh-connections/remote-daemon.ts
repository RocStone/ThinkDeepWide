import { linuxX64EngineFeedIdentity } from "../install/remote-engine-feed.js";

export const SSH_REMOTE_TUNNEL_PORT_BASE = 42_100;
export const SSH_REMOTE_TUNNEL_PORT_SPAN = 900;

export function allocateSshRemoteTunnelPort(hostId: string): number {
  let hash = 2_166_136_261;
  for (let index = 0; index < hostId.length; index += 1) {
    hash ^= hostId.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return (
    SSH_REMOTE_TUNNEL_PORT_BASE + ((hash >>> 0) % SSH_REMOTE_TUNNEL_PORT_SPAN)
  );
}

export const SSH_REMOTE_ENGINE_INSTALL = `
file_sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "\$1" | awk '{print \$1}'
  else
    shasum -a 256 "\$1" | awk '{print \$1}'
  fi
}
pin_sha256() {
  python3 -c 'import json,sys
pin=json.load(open(sys.argv[1]))
entry=pin.get(sys.argv[2]) or {}
print(entry.get("sha256") or "")
' "\$1" "\$2"
}
feed_component_is_safe() {
  case "\$1" in
    ""|"."|".."|*[!A-Za-z0-9._-]*) return 1 ;;
    *) return 0 ;;
  esac
}
feed_identity_is_safe() {
  re_feed_repo="\${BB_REMOTE_ENGINE_FEED_REPO:-}"
  re_feed_tag="\${BB_REMOTE_ENGINE_FEED_TAG:-}"
  re_feed_owner="\${re_feed_repo%%/*}"
  re_feed_project="\${re_feed_repo#*/}"
  [ "\${re_feed_owner}" != "\${re_feed_project}" ] || return 1
  feed_component_is_safe "\${re_feed_owner}" || return 1
  feed_component_is_safe "\${re_feed_project}" || return 1
  feed_component_is_safe "\${re_feed_tag}" || return 1
  return 0
}
engine_unavailable() {
  echo "ThinkDeepWide engines are not available for \${platform}." >&2
  echo "Compiled remote engines are not published yet. Open https://github.com/RocStone/ThinkDeepWide/issues/new?title=Remote+engine+unavailable+\${platform}" >&2
  exit 1
}
engine_matches_pin() {
  re_dest=\$1
  re_name=\$2
  re_wanted=\$(pin_sha256 "\${pin_wanted}" "\$re_name")
  [ -n "\$re_wanted" ] || return 1
  [ -x "\$re_dest" ] || return 1
  re_have=\$(file_sha256 "\$re_dest")
  [ "\$re_have" = "\$re_wanted" ]
}
fetch_engine_asset() {
  re_name=\$1
  re_dest=\$2
  re_timeout=\$3
  case "\$re_name" in
    pin.json|codex-app-server|codex-code-mode-host|xai-grok-pager) ;;
    *) return 1 ;;
  esac
  if [ "\$platform" = linux-x64 ] && feed_identity_is_safe; then
    if curl -f -L -sS --connect-timeout 10 --max-time "\$re_timeout" -o "\$re_dest" "https://github.com/\${re_feed_repo}/releases/download/\${re_feed_tag}/\$re_name"; then
      return 0
    fi
  fi
  curl -f -L -sS --connect-timeout 10 --max-time "\$re_timeout" -o "\$re_dest" "\${server_url}/install/engines/\${platform}/\$re_name"
}
install_engine() {
  dest="\${data_dir}/engines/\$1"
  if engine_matches_pin "\$dest" "\$1"; then
    return 0
  fi
  echo "ROC_ENGINE_PROGRESS \$1" >&2
  if ! fetch_engine_asset "\$1" "\${dest}.part" 3600; then
    rm -f "\${dest}.part"
    return 1
  fi
  chmod +x "\${dest}.part"
  re_wanted=\$(pin_sha256 "\${pin_wanted}" "\$1")
  re_have=\$(file_sha256 "\${dest}.part")
  if [ -z "\$re_wanted" ] || [ "\$re_have" != "\$re_wanted" ]; then
    rm -f "\${dest}.part"
    return 1
  fi
  mv "\${dest}.part" "\$dest"
}
pin_wanted="\${data_dir}/engines/pin.json.wanted"
echo "ROC_ENGINE_PROGRESS pin" >&2
if ! fetch_engine_asset pin.json "\${pin_wanted}" 60; then
  rm -f "\${pin_wanted}"
  engine_unavailable
fi
install_engine codex-app-server || true
install_engine codex-code-mode-host || true
install_engine xai-grok-pager || true
if ! engine_matches_pin "\${data_dir}/engines/codex-app-server" codex-app-server; then
  engine_unavailable
fi
if ! engine_matches_pin "\${data_dir}/engines/codex-code-mode-host" codex-code-mode-host; then
  engine_unavailable
fi
if ! engine_matches_pin "\${data_dir}/engines/xai-grok-pager" xai-grok-pager; then
  engine_unavailable
fi
mv "\${pin_wanted}" "\${data_dir}/engines/pin.json"
`.trim();

export const SSH_REMOTE_DAEMON_BOOTSTRAP = `
set -eu
host_id=\${BB_HOST_ID:?}
server_url=\${BB_SERVER_URL:?}
machines_root="\${HOME}/.thinkdeepwide-machines"
legacy_machines_root="\${HOME}/.bb-machines"
if [ ! -e "\${machines_root}/ssh-\${host_id}" ]; then
  if [ -d "\${legacy_machines_root}/ssh-\${host_id}" ]; then
    machines_root="\${legacy_machines_root}"
  fi
fi
if [ -d "\${machines_root}" ]; then
  for env_file in "\${machines_root}/provider-env" "\${machines_root}"/ssh-*/provider-env; do
    if [ -f "\${env_file}" ]; then
      tmp="\${env_file}.rewriting"
      sed "s|\${legacy_machines_root}|\${machines_root}|g" "\${env_file}" > "\${tmp}"
      mv "\${tmp}" "\${env_file}"
    fi
  done
fi
data_dir="\${machines_root}/ssh-\${host_id}"
npm_prefix="\${data_dir}/npm"
port_file="\${data_dir}/host-daemon-port"
port_registry="\${machines_root}/host-daemon-ports"
allow_scripts="--allow-scripts=better-sqlite3,node-pty,@parcel/watcher"
mkdir -p "\${data_dir}/logs" "\${npm_prefix}" "\${port_registry}" "\${data_dir}/engines"
os=\$(uname -s)
arch=\$(uname -m)
platform=""
if [ "\${os}" = Darwin ] && [ "\${arch}" = arm64 ]; then
  platform=darwin-arm64
elif [ "\${os}" = Darwin ] && [ "\${arch}" = x86_64 ]; then
  platform=darwin-x64
elif [ "\${os}" = Linux ] && [ "\${arch}" = x86_64 ]; then
  platform=linux-x64
elif [ "\${os}" = Linux ] && [ "\${arch}" = aarch64 ]; then
  platform=linux-arm64
else
  echo "ThinkDeepWide has no engine for \${os} \${arch}." >&2
  echo "Open https://github.com/RocStone/ThinkDeepWide/issues/new?title=Remote+engine+unavailable" >&2
  exit 1
fi
${SSH_REMOTE_ENGINE_INSTALL}
echo "ROC_ENGINE_PROGRESS host-daemon" >&2
export BB_CODEX_APP_SERVER_PATH="\${data_dir}/engines/codex-app-server"
export BB_GROK_CLI_PATH="\${data_dir}/engines/xai-grok-pager"
for env_file in "\${machines_root}/provider-env" "\${data_dir}/provider-env"; do
  if [ -f "\${env_file}" ]; then
    set -a
    . "\${env_file}"
    set +a
  fi
done
: "\${BB_GROK_SESSION_STATE_HOME:=\${data_dir}/grok-sessions}"
: "\${BB_CODEX_SESSION_STATE_HOME:=\${data_dir}/codex-sessions}"
: "\${BB_CODEX_SQLITE_HOME:=\${data_dir}/codex-sqlite}"
export BB_GROK_SESSION_STATE_HOME BB_CODEX_SESSION_STATE_HOME BB_CODEX_SQLITE_HOME
mkdir -p "\${BB_GROK_SESSION_STATE_HOME}" "\${BB_CODEX_SESSION_STATE_HOME}" "\${BB_CODEX_SQLITE_HOME}"
port_is_free() {
  node -e '
    const net = require("node:net");
    const server = net.createServer();
    server.once("error", () => process.exit(1));
    server.listen({ host: "127.0.0.1", port: Number(process.argv[1]), exclusive: true }, () => {
      server.close((error) => process.exit(error ? 1 : 0));
    });
  ' "\$1" >/dev/null 2>&1
}
status_matches() {
  node -e '
    const [port, expectedHostId, expectedServerUrl] = process.argv.slice(1);
    const normalize = (value) => {
      const url = new URL(String(value));
      if (url.hostname === "localhost") url.hostname = "127.0.0.1";
      return url.href.replace(/\\/$/u, "");
    };
    void (async () => {
      const response = await fetch("http://127.0.0.1:" + port + "/status", {
        signal: AbortSignal.timeout(750),
      });
      if (!response.ok) process.exit(1);
      const status = await response.json();
      process.exit(
        status &&
          status.hostId === expectedHostId &&
          normalize(status.serverUrl) === normalize(expectedServerUrl)
          ? 0
          : 1,
      );
    })().catch(() => process.exit(1));
  ' "\$1" "\${host_id}" "\${server_url}"
}
claim_port() {
  mkdir "\${port_registry}/\$1" 2>/dev/null || {
    [ "\$(sed -n "1p" "\${port_registry}/\$1/data-dir" 2>/dev/null || true)" = "\${data_dir}" ]
  }
}
release_port() {
  if [ "\$(sed -n "1p" "\${port_registry}/\$1/data-dir" 2>/dev/null || true)" = "\${data_dir}" ]; then
    rm -f "\${port_registry}/\$1/data-dir"
    rmdir "\${port_registry}/\$1" 2>/dev/null || true
  fi
}
try_port() {
  if claim_port "\$1" && { port_is_free "\$1" || status_matches "\$1"; }; then
    printf "%s\\n" "\$1" >"\${port_file}"
    printf "%s\\n" "\${data_dir}" >"\${port_registry}/\$1/data-dir"
    printf "%s\\n" "\$1"
    return 0
  fi
  release_port "\$1"
  return 1
}
pick_port() {
  if [ -f "\${port_file}" ]; then
    stored=\$(sed -n "1p" "\${port_file}")
    if [ -n "\${stored}" ] && try_port "\${stored}"; then
      return 0
    fi
  fi
  candidate=42100
  while [ "\${candidate}" -le 65535 ]; do
    if try_port "\${candidate}"; then
      return 0
    fi
    candidate=\$((candidate + 1))
  done
  echo "Could not find an available host-daemon port." >&2
  exit 1
}
port=\$(pick_port)
if status_matches "\${port}"; then
  while status_matches "\${port}"; do
    sleep 5
  done
  exit 0
fi
tarball="\${data_dir}/bb-app.tgz"
curl -fsS --connect-timeout 10 --max-time 300 -o "\${tarball}" "\${server_url}/install/bb-app.tgz"
npm install -g "\${allow_scripts}" --prefix "\${npm_prefix}" "\${tarball}"
rm -f "\${tarball}"
bb_app="\${npm_prefix}/bin/bb-app"
if [ ! -x "\${bb_app}" ]; then
  echo "npm installed bb-app, but \${bb_app} is missing." >&2
  exit 1
fi
export BB_DATA_DIR="\${data_dir}"
export BB_APP_NPM_PREFIX="\${npm_prefix}"
exec "\${bb_app}" host-daemon \\
  --server-url "\${server_url}" \\
  --host-id "\${host_id}" \\
  --enroll-key "\${BB_HOST_ENROLL_KEY:?}" \\
  --host-daemon-port "\${port}" \\
  --auto-update
`.trim();

function quoteRemoteShell(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function buildSshRemoteDaemonArgs(args: {
  alias: string;
  hostId: string;
  enrollKey: string;
  remoteTunnelPort: number;
}): string[] {
  const serverUrl = `http://127.0.0.1:${args.remoteTunnelPort}`;
  const feed = linuxX64EngineFeedIdentity();
  const remoteCommand = [
    "env",
    `BB_HOST_NAME=${quoteRemoteShell(args.alias)}`,
    `BB_HOST_ID=${quoteRemoteShell(args.hostId)}`,
    `BB_HOST_ENROLL_KEY=${quoteRemoteShell(args.enrollKey)}`,
    `BB_SERVER_URL=${quoteRemoteShell(serverUrl)}`,
    `BB_REMOTE_ENGINE_FEED_REPO=${quoteRemoteShell(feed.repo)}`,
    `BB_REMOTE_ENGINE_FEED_TAG=${quoteRemoteShell(feed.tag)}`,
    "sh",
    "-c",
    quoteRemoteShell(SSH_REMOTE_DAEMON_BOOTSTRAP),
  ].join(" ");
  return [
    "-o",
    "BatchMode=yes",
    "-o",
    "ClearAllForwardings=yes",
    args.alias,
    "--",
    remoteCommand,
  ];
}

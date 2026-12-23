# @bb/desktop

macOS and Linux Electron shell for ThinkDeepWide. The desktop app loads the
ThinkDeepWide web UI. On macOS, the packaged app and the Dev shell connect to a
shared Server/Host runtime in the product data directory; the first client
starts a detached packaged `bb-app` runtime and each client keeps a connection
lease. The runtime stops after the last client leaves. The Dev page remains
Vite-served and its source Server/Host is managed by the development launcher.
Linux keeps the existing Electron-owned `bb-app` lifecycle.

## Development

From the repo root, the full source dev loop is:

```bash
pnpm dev:desktop
```

That starts the source dev server and the Electron shell through
`scripts/bb-dev-app`. To run only the desktop package task directly:

```bash
pnpm exec turbo run dev --filter=@bb/desktop
```

The dev script builds the `bb-app` package, compiles the Electron main/preload files, and
opens Electron directly. When started through `scripts/bb-dev-app`, the
development launcher owns the source Server/Host processes. By default it uses
the same product session data directory, `~/.thinkdeepwide`, as the packaged
app and deterministic high ports as the main repo dev launcher. Use the launcher's `--isolated-data` option when
the checkout needs its own `~/.thinkdeepwide-dev/<checkout-instance>` directory.
The launcher prints the resolved data dir, server URL, and Electron user-data
dir at startup. It intentionally overwrites inherited
`BB_DATA_DIR`, `BB_SERVER_PORT`, `BB_SERVER_URL`, and `BB_HOST_DAEMON_PORT` so a
desktop dev run launched from an existing ThinkDeepWide session still targets the current
checkout. Set `BB_DESKTOP_USER_DATA_DIR` to override only Electron's user-data
directory.

The launcher probes the checkout's Vite app port at startup and adapts:

- **`pnpm dev` is already running** (Vite reachable): the shell loads the Vite
  dev URL, so you get live source and HMR for `@bb/app` changes — no rebuild
  needed. It still attaches to the same running server/daemon for all API/WS
  traffic. The launcher prints `app <url> (Vite dev server — live reload)`. This
  is the fast loop for iterating on the desktop UI.
- **`pnpm dev` is not running**: the shell starts or attaches to a packaged
  `bb-app` runtime and loads the built UI it serves, so you must rebuild
  (re-run this task) to pick up source changes. On macOS this runtime is
  detached and shared by clients; on Linux it remains Electron-owned. The
  launcher prints `app (own packaged bb-app runtime — …)`.

The override is plumbed via `BB_DESKTOP_APP_URL`, which the launcher only sets
when Vite is confirmed reachable; it is never set in packaged builds, so
production always loads the server's own built UI.

To run the slower unpacked Electron Builder app, which more closely matches the
packaged runtime and keeps native dependencies rebuilt for Electron's bundled
Node runtime:

```bash
pnpm exec turbo run start --filter=@bb/desktop
```

Electron is pinned to `41.7.0`, the highest stable line verified to rebuild the
packaged native modules with the current dependency set. Electron 42.2.0 was
tested, but `better-sqlite3@12.10.0` does not compile against Electron ABI 146.
Revisit the pin when `better-sqlite3` ships support or prebuilds for that ABI.

## Validation

```bash
pnpm exec turbo run typecheck --filter=@bb/desktop --filter=bb-app
pnpm exec turbo run build --filter=@bb/desktop
pnpm exec turbo run test --filter=@bb/desktop --filter=bb-app --force
pnpm exec turbo run dev --filter=@bb/desktop
```

## Packaging

```bash
pnpm exec turbo run desktop:build --filter=@bb/desktop
pnpm exec turbo run smoke:packaged --filter=@bb/desktop
```

产物默认写入 `apps/desktop/release/`，macOS 目标为 arm64。日常本地打包复用 `scripts/run-electron-builder.mjs --mac --dir --arm64`；输出目录可通过 `-c.directories.output=/绝对路径` 指定，无须修改脚本。入口从本机钥匙串发现带私钥的有效 Apple Development 证书，将证书指纹和团队标识保存到 `apps/desktop/.macos-signing.local.json`，该文件已被 Git 忽略；可用 `ROC_MACOS_SIGNING_CONFIG` 指定其他本地路径。后续优先复用配置中的证书；证书失效或缺失时重新发现同团队证书，多个候选时提示选择，不自动更换团队。首次使用只有一个候选时自动保存；没有候选时，先在 Xcode → Settings → Accounts → Manage Certificates 中获取 Apple Development 证书，再运行打包，脚本会自动发现并保存配置。配置只保存选择信息，私钥始终留在钥匙串，复制配置不能替代导入证书及私钥；换电脑也可以在同一 Apple 团队申请当地证书。签名后仍校验 Apple 证书链、选定证书、团队及应用标识。首次切换身份时按系统提示授权，后续授权延续须通过两版升级验收。本机真实验收表明，自签证书即使保持同一身份规则，钥匙串仍按每个构建的代码哈希保存访问分区，不能用于跨版本免重复授权；完整发布凭据走既有证书与公证流程，不能与本地身份混用来替换已授权应用。

### Linux (AppImage, x64)

Linux packaging targets x64 glibc-based distributions. Install `python3`,
`make`, and a C++20-capable `g++` so node-gyp can build native dependencies
when compatible prebuilt binaries are unavailable. This also applies to enrolled
SSH Hosts: the host-only package includes `better-sqlite3`. On the tested Linux
(glibc 2.28), its Node 26 prebuild required glibc 2.29 and the default GCC 8
could not compile the fallback; the already installed GCC Toolset 14 succeeded.
Select that toolchain in the dedicated Host provider environment when needed;
do not change system libraries or the compiler for unrelated tasks.

From the repo root, build an unpacked app, an AppImage distribution, or smoke
test the current packaged output with:

```bash
pnpm --filter @bb/desktop run package:linux
pnpm --filter @bb/desktop run dist:linux
pnpm --filter @bb/desktop run smoke:packaged
```

Running an AppImage normally requires FUSE and, on some distributions, the
`libfuse2` compatibility package. If FUSE is unavailable, launch it with
`--appimage-extract-and-run` instead.

Linux users whose window manager supplies all window controls can remove the
native Electron title bar with `--no-window-frame`:

```bash
./thinkdeepwide-<version>-<arch>.AppImage --no-window-frame
```

The native frame remains the default. Changing this startup option requires a
full desktop app restart.

Linux users can opt into a transparent Electron window with
`--transparent-window`:

```bash
./thinkdeepwide-<version>-<arch>.AppImage --transparent-window
```

The window remains opaque by default. Transparency also requires a compositor
that supports it, and Electron documents limitations including unsupported
window shaping and unreliable resize behavior on some platforms. The flag can
be combined with `--no-window-frame`, and changing it requires a full desktop
app restart.

CI builds Linux artifacts on the pinned `ubuntu-22.04` runner. The AppImage
links against the build machine's glibc, so that pin sets the oldest
distribution that can run a published build. Raise it deliberately.

Linux gets both update paths, but they are not equivalent:

- The JSON version feed (`desktop-version-linux.json`) is polled on every Linux
  install and reports that a newer release exists.
- Self-installing auto-update runs only inside an AppImage whose directory the
  app can write to. electron-updater detects the AppImage through the `APPIMAGE`
  environment variable, and its install step unlinks the running file _before_
  moving the replacement in — so a read-only directory would delete the app and
  leave nothing behind. Both the startup check and the install handler verify
  write and search access on the parent directory first.
- Everything else — an extracted directory, a distribution package, or an
  AppImage in a read-only location — reports new versions without installing
  them.

The Linux AppImage is unsigned, and electron-updater performs no signature
check on Linux: it verifies only the SHA-512 recorded in the update metadata
that ships beside it. macOS installs through Squirrel, which additionally
requires the replacement to satisfy the running app's code-signing
requirement. Write access to the release assets is therefore sufficient to
push code to Linux clients. Treat the release token accordingly.

## Releasing

`bb-app` and `@bb/desktop` versions are LOCKED in lockstep. The desktop package
depends on `bb-app: workspace:*`, and the displayed release version string must
match `packages/bb-app/package.json`.

To bump for a release:

```bash
node scripts/bump-version.mjs <new-version>
```

Then commit and ship through the normal `sawyer-next` → `main` flow. You can also
use `--patch`, `--minor`, or `--major` instead of an explicit version.

CI enforces this lockstep. Direct edits that leave
`packages/bb-app/package.json` and `apps/desktop/package.json` with different
versions fail the build. Never edit either package version directly for a
release; use `scripts/bump-version.mjs` so both files move together.

The product release source is the public `RocStone/ThinkDeepWide` repository.
Use versioned stable tags (`v<app version>`) and upload the complete release before
publishing. The desktop updater uses the GitHub provider to discover each release
and its platform metadata; filenames may contain the version and architecture.
The old moving `desktop-latest` workflow is not the product publishing procedure.
Existing GitHub Actions remain disabled; this change does not publish anything.

| Platform | Artifacts | Update metadata |
| --- | --- | --- |
| macOS | `.dmg` for first install; `.zip` for automatic updates (arm64) | `latest-mac.yml` |
| Linux | `.AppImage` (x64) | `latest-linux.yml` |
| Windows | NSIS (x64; native acceptance pending) | `latest.yml` |

The optional `desktop-version*.json` feeds are only used on builds without
in-place update support. They must match the release metadata. Stable auto-update
uses only native updater state, avoiding competing version feeds. Keep old
release assets; do not rename generated packages without regenerating metadata.

Dev shells and Nightly do not consume stable updates, including with old debug
override environment variables. `BB_DESKTOP_RELEASE_CHANNEL=nightly` still selects
the distinct Nightly identity for builds, but does not enable update checks.

## Bilingual DMG

`scripts/generate-dmg-background.swift` renders a Finder background and an
`Installation.txt` file from `assets/install-guide.json`. Packaging runs the
renderer automatically and uses the actual app icon plus an Applications shortcut.
The complete English instructions precede the complete Chinese instructions.
Unnotarized builds explain Open Anyway and apologize while Developer ID is being
arranged. Notarized builds show only installation instructions. Generated images
and text under `build/dmg/` are not committed.

The current local package has an Apple Development signature; it is not Developer
ID-signed or notarized. Signature validation stays enabled. A Gatekeeper exception
cannot repair an updater signature rejection. Developer ID migration requires a
separate upgrade check; a one-time manual DMG install may be necessary.
See product release and installation rules.

## About panel

The app menu's About item opens a message box listing the facts a bug report
needs: version, build type, commit, build date and how old that build is
("3 days old"), plugin SDK version, Electron version, and OS. Its **Copy**
button puts that whole block on the clipboard. The age is computed when the
dialog opens, so a long-running session still reports it correctly.

The native About panel is populated too, minus the age, since Electron takes
those options once at startup. `scripts/build.mjs` bakes the build-time half of
the facts into the bundles:

| Variable                | Default when unset                                    |
| ----------------------- | ----------------------------------------------------- |
| `BB_DESKTOP_COMMIT`     | `GITHUB_SHA`, else `git rev-parse HEAD`, else unknown |
| `BB_DESKTOP_BUILD_DATE` | The build's own timestamp, ISO 8601                   |

The plugin SDK version is read from `packages/plugin-sdk/package.json` at build
time. A checkout with no git metadata reports `Commit: unknown` rather than
failing the build.

## macOS signing + notarization

The desktop package is ready for Developer ID signing and Apple notarization.
Local builds use the pinned certificate described under Packaging and skip
notarization. To activate signed and notarized release artifacts, add these
GitHub Actions secrets:

| Secret                       | Value                                                                                                                                                                                  |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MACOS_CERTIFICATE_P12`      | Base64-encoded `.p12` exported from Keychain Access for a `Developer ID Application` certificate and its private key. On macOS: `base64 -i DeveloperID.p12 -o certificate.base64.txt`. |
| `MACOS_CERTIFICATE_PASSWORD` | Password used when exporting the `.p12`.                                                                                                                                               |
| `MACOS_CERTIFICATE_NAME`     | Optional certificate common name, without the `Developer ID Application:` prefix. Leave unset when the `.p12` contains a single usable identity and electron-builder can derive it.    |
| `APPLE_ID`                   | Apple ID email for the Developer Program account.                                                                                                                                      |
| `APPLE_APP_PASSWORD`         | App-specific password from `appleid.apple.com` under Sign-In and Security.                                                                                                             |
| `APPLE_TEAM_ID`              | Developer Team ID from `developer.apple.com/account` membership details.                                                                                                               |

The local packaging wrapper uses the pinned Apple Development identity when full
release credentials are absent. It enables Developer ID signing and notarization
when all required release credentials are provided; partial credentials fail.
No release is published as part of local validation. Public release checks and
Developer ID migration remain unverified until actual release artifacts exist.

Installed stable builds check on startup, hourly, and after activation when the
last attempt is at least 15 minutes old. Updates download in the background; the
sidebar icon appears only when installation is ready. Restart requires confirmation
and ordinary quit does not install. A failed download or verification offers retry
and the public release page for manual installation.

To verify a downloaded or unpacked build:

```bash
spctl --assess --verbose /path/to/ThinkDeepWide.app
codesign --verify --deep --strict --verbose=2 /path/to/ThinkDeepWide.app
```

## Debugging

Use the View menu to toggle DevTools. To open them automatically on launch, set
`BB_DESKTOP_OPEN_DEVTOOLS=1`:

```bash
BB_DESKTOP_OPEN_DEVTOOLS=1 apps/desktop/release/mac-arm64/ThinkDeepWide.app/Contents/MacOS/ThinkDeepWide
```

On macOS, the desktop app attaches to or starts the detached shared `bb-app`
runtime; on Linux it may spawn an Electron-owned runtime. Server and daemon
logs land under `~/.thinkdeepwide/logs/` or `$BB_DATA_DIR/logs/` when
`BB_DATA_DIR` is set.

To verify attach-if-found manually, start a compatible ThinkDeepWide runtime
with the repository launcher first, then launch the desktop app:

```bash
scripts/bb-dev-app current
pnpm exec turbo run dev --filter=@bb/desktop
```

The desktop supervisor handles normal quits plus `SIGINT` and `SIGTERM`. On
macOS, closing the desktop client's lease lets the detached shared runtime exit
when no client remains. Linux writes a PID file so the next launch can reap a
stale Electron-owned `bb-app` launcher. Hard crashes such as process aborts,
segfaults, or kernel-level kills cannot run cleanup in the crashing process; the
Linux startup PID-file reap is the recovery path for those cases.

const { execFileSync } = require("node:child_process");
const { X509Certificate } = require("node:crypto");
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const { dirname, join, resolve } = require("node:path");

const configPath = resolve(
  process.env.ROC_MACOS_SIGNING_CONFIG ||
    join(__dirname, "../.macos-signing.local.json"),
);

function resolveIdentity({ discover = true, run = execFileSync } = {}) {
  let saved;
  try {
    saved = JSON.parse(readFileSync(configPath, "utf8"));
    if (
      !/^[A-F0-9]{40}$/u.test(saved.identityHash) ||
      !/^[A-Z0-9]{10}$/u.test(saved.teamIdentifier)
    ) {
      throw new Error(`Invalid macOS signing configuration: ${configPath}`);
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  // Config inspection and the afterSign hook reuse the exact selected identity.
  if (!discover && saved) return saved;
  if (process.platform !== "darwin") {
    throw new Error(
      `Create the local macOS signing configuration on a Mac: ${configPath}`,
    );
  }
  const identities = run(
    "/usr/bin/security",
    ["find-identity", "-v", "-p", "codesigning"],
    { encoding: "utf8" },
  );
  const validHashes = new Set(
    [
      ...identities.matchAll(/\b([A-F0-9]{40}) "Apple Development:[^"\n]+"/gu),
    ].map((match) => match[1]),
  );
  if (saved && validHashes.has(saved.identityHash)) return saved;

  const certificates = run(
    "/usr/bin/security",
    ["find-certificate", "-a", "-p"],
    { encoding: "utf8" },
  );
  const candidates = new Map();
  for (const pem of certificates.match(
    /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/gu,
  ) || []) {
    const certificate = new X509Certificate(pem);
    const identityHash = certificate.fingerprint.replaceAll(":", "");
    const teamIdentifier =
      certificate.subject.match(/^OU=([A-Z0-9]{10})$/mu)?.[1];
    if (
      validHashes.has(identityHash) &&
      teamIdentifier &&
      (!saved || saved.teamIdentifier === teamIdentifier)
    ) {
      candidates.set(identityHash, { identityHash, teamIdentifier });
    }
  }
  if (candidates.size !== 1) {
    const hint =
      candidates.size === 0
        ? "No usable Apple Development certificate with its private key was found. In Xcode > Settings > Accounts, sign in, select your team, then Manage Certificates > + > Apple Development; rerun packaging afterwards."
        : "Multiple Apple Development identities are available. Select one by saving its identityHash and teamIdentifier in the local configuration.";
    throw new Error(
      `${hint} Configuration: ${configPath}${saved ? `; keep team ${saved.teamIdentifier}` : ""}. Candidates: ${JSON.stringify([...candidates.values()])}`,
    );
  }
  const selected = [...candidates.values()][0];
  mkdirSync(dirname(configPath), { recursive: true });
  writeFileSync(configPath, `${JSON.stringify(selected, null, 2)}\n`, {
    mode: 0o600,
  });
  return selected;
}

function verifyBundle(
  appPath,
  appId,
  run = execFileSync,
  identity = resolveIdentity({ discover: false }),
) {
  const { identityHash, teamIdentifier } = identity;
  if (!/^com\.thinkdeepwide\.app(?:\.(?:dev|nightly))?$/u.test(appId)) {
    throw new Error(`Unexpected macOS application identity: ${appId}`);
  }
  run(
    "/usr/bin/codesign",
    [
      "--verify",
      "--deep",
      "--strict",
      "-R",
      `=identifier "${appId}" and certificate leaf = H"${identityHash}" and anchor apple generic and certificate leaf[subject.OU] = "${teamIdentifier}"`,
      appPath,
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  const details = run("/usr/bin/codesign", ["-d", "-r-", appPath], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  // codesign writes the designated requirement to stdout, diagnostics to stderr.
  if (!details.includes("designated =>") || /\bcdhash\b/u.test(details)) {
    throw new Error(
      "macOS signing must use a certificate-based designated requirement, not a build-specific code hash.",
    );
  }
}

async function afterSign(context) {
  if (context.electronPlatformName !== "darwin") return;
  const { appInfo } = context.packager;
  verifyBundle(
    join(context.appOutDir, `${appInfo.productFilename}.app`),
    appInfo.id,
  );
}

module.exports = afterSign;
module.exports.resolveIdentity = resolveIdentity;
module.exports.verifyBundle = verifyBundle;

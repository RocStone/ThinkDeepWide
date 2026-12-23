import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { readdir, readFile, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const desktopRequire = createRequire(join(scriptDirectory, "../package.json"));
const builderRequire = createRequire(
  desktopRequire.resolve("electron-builder"),
);
const appBuilderRequire = createRequire(
  builderRequire.resolve("app-builder-lib"),
);
const asar = appBuilderRequire("@electron/asar");
const typescript = desktopRequire("typescript");

const JAVASCRIPT_EXTENSIONS = new Set([".cjs", ".js", ".mjs"]);
const EXTENSIONLESS_JAVASCRIPT_PATHS = new Set([
  "/node_modules/bb-app/host-daemon/dist/tdw",
  "/node_modules/bb-app/host-daemon/dist/title",
]);
const REQUIRED_PROFILE_PATHS = [
  "/dist/javascript-build-profile.json",
  "/node_modules/bb-app/dist/javascript-build-profile.json",
  "/node_modules/bb-app/server/dist/javascript-build-profile.json",
  "/node_modules/bb-app/host-daemon/dist/javascript-build-profile.json",
];
const REQUIRED_LICENSE_PATHS = [
  "/dist/licenses/bb-LICENSE.txt",
  "/node_modules/bb-app/dist/licenses/bb-LICENSE.txt",
];
const LICENSE_MARKERS = ["MIT License", "Copyright (c) 2026 Michael Yong"];
const PRIVATE_WORKSPACE_SOURCE = [
  /^\/(?:src|scripts)(?:\/|$)/u,
  /^\/(?:apps|packages)\/[^/]+\/(?:src|scripts|test|tests)(?:\/|$)/u,
  /^\/node_modules\/@bb(?:\/|$)/u,
  /^\/node_modules\/bb-app\/(?:src|scripts|test|tests|server\/(?:src|test|tests)|host-daemon\/(?:src|test|tests)|app\/(?:src|test|tests)|cli\/(?:src|test|tests))(?:\/|$)/u,
];
const CREDENTIAL_FILE =
  /^(?:\.env(?:\..*)?|\.npmrc|auth(?:entication)?\.json|device\.bin|session\.bin|public-installation\.json|credentials?(?:\.json)?|secrets?(?:\.json)?|tokens?(?:\.json)?|private[-_]?key(?:\..*)?|id_(?:rsa|ed25519)(?:\..*)?|.*\.(?:key|pem))$/iu;
const VERIFICATION_PATH =
  /(?:^|\/)\.turbo(?:\/|$)|(?:^|\/)roc-verification(?:\/|$)|(?:^|\/)(?:verification|verification-log|verification-logs)\.(?:json|log)$/iu;
const SOURCE_MAPPING_COMMENT = /^[#@]\s*sourceMappingURL\s*=/iu;
const LEGAL_COMMENT = /^(?:!|@license\b|@preserve\b|@copyright\b)/iu;

function normalizedRelativePath(value) {
  const path = value.startsWith("/") ? value : `/${value}`;
  return path.replaceAll("\\", "/");
}

function displayPath(record) {
  return `${record.root}:${record.relative}`;
}

function createRecord({ root, relative, size, read }) {
  let cached;
  return {
    root,
    relative: normalizedRelativePath(relative),
    size,
    async read() {
      if (cached === undefined) cached = await read();
      return cached;
    },
  };
}

function fileExtension(path) {
  const index = path.lastIndexOf(".");
  return index < 0 ? "" : path.slice(index).toLowerCase();
}

function isJavaScriptRecord(record) {
  return (
    JAVASCRIPT_EXTENSIONS.has(fileExtension(record.relative)) ||
    EXTENSIONLESS_JAVASCRIPT_PATHS.has(record.relative)
  );
}

function isLicenseRecord(record) {
  const name = basename(record.relative);
  return /(?:^|[._-])(?:license|notice|copying)(?:[._-]|$)/iu.test(name);
}

function licenseKind(record) {
  const name = basename(record.relative).toLowerCase();
  if (/(?:^|[._-])license(?:[._-]|$)/u.test(name)) return "LICENSE";
  if (/(?:^|[._-])notice(?:[._-]|$)/u.test(name)) return "NOTICE";
  return "COPYING";
}

function isPrivateWorkspaceSource(record) {
  return PRIVATE_WORKSPACE_SOURCE.some((pattern) =>
    pattern.test(record.relative),
  );
}

function isCredentialRecord(record) {
  return CREDENTIAL_FILE.test(basename(record.relative));
}

function isVerificationRecord(record) {
  return VERIFICATION_PATH.test(record.relative);
}

function isBbAppJavaScript(record) {
  return (
    record.relative.startsWith("/node_modules/bb-app/dist/") ||
    record.relative.startsWith("/node_modules/bb-app/app/dist/") ||
    record.relative.startsWith("/node_modules/bb-app/server/dist/") ||
    record.relative.startsWith("/node_modules/bb-app/host-daemon/dist/")
  );
}

function isDesktopJavaScript(record) {
  return record.relative.startsWith("/dist/");
}

function sourceComments(source) {
  const sourceFile = typescript.createSourceFile(
    "artifact.js",
    source,
    typescript.ScriptTarget.Latest,
    false,
    typescript.ScriptKind.JS,
  );
  const ranges = new Map();
  const addRanges = (commentRanges) => {
    for (const range of commentRanges ?? []) {
      const key = `${range.pos}:${range.end}`;
      if (ranges.has(key)) continue;
      const sourceText = source.slice(range.pos, range.end);
      const isLineComment = sourceText.startsWith("//");
      ranges.set(key, {
        end: range.end,
        kind: isLineComment ? "line" : "block",
        source: sourceText,
        text: sourceText.slice(2, isLineComment ? undefined : -2),
      });
    }
  };
  const visit = (node) => {
    addRanges(typescript.getLeadingCommentRanges(source, node.pos));
    addRanges(typescript.getTrailingCommentRanges(source, node.pos));
    addRanges(typescript.getLeadingCommentRanges(source, node.end));
    addRanges(typescript.getTrailingCommentRanges(source, node.end));
    typescript.forEachChild(node, visit);
  };
  visit(sourceFile);
  return [...ranges.values()].sort((left, right) => left.end - right.end);
}

function analyzeJavaScript(source) {
  const comments = sourceComments(source);
  const legalComments = comments.filter((comment) =>
    LEGAL_COMMENT.test(comment.text.trimStart()),
  );
  const trailingSourceMappingComments = comments.filter(
    (comment) =>
      SOURCE_MAPPING_COMMENT.test(comment.text.trimStart()) &&
      source.slice(comment.end).trim().length === 0,
  );
  return { comments, legalComments, trailingSourceMappingComments };
}

function summarizeRecords(records) {
  return {
    fileCount: records.length,
    totalBytes: records.reduce((total, record) => total + record.size, 0),
  };
}

function summarizeMappings(records, analyses) {
  let fileCount = 0;
  let commentCount = 0;
  let totalBytes = 0;
  for (const record of records) {
    const count =
      analyses.get(record)?.trailingSourceMappingComments.length ?? 0;
    if (count === 0) continue;
    fileCount += 1;
    commentCount += count;
    totalBytes += analyses
      .get(record)
      .trailingSourceMappingComments.reduce(
        (total, comment) => total + Buffer.byteLength(comment.source, "utf8"),
        0,
      );
  }
  return { fileCount, commentCount, totalBytes };
}

function summarizeLegalComments(records, analyses) {
  let fileCount = 0;
  let commentCount = 0;
  let totalBytes = 0;
  for (const record of records) {
    const comments = analyses.get(record)?.legalComments ?? [];
    if (comments.length === 0) continue;
    fileCount += 1;
    commentCount += comments.length;
    totalBytes += comments.reduce(
      (total, comment) => total + Buffer.byteLength(comment.source, "utf8"),
      0,
    );
  }
  return { fileCount, commentCount, totalBytes };
}

async function walkUnpacked(rootDirectory) {
  const records = [];
  async function visit(directory, relativeDirectory) {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (error?.code === "ENOENT") return;
      throw error;
    }
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const filePath = join(directory, entry.name);
      const relativePath = join(relativeDirectory, entry.name);
      if (entry.isDirectory()) {
        await visit(filePath, relativePath);
        continue;
      }
      if (!entry.isFile()) continue;
      const fileStats = await stat(filePath);
      records.push(
        createRecord({
          root: "app.asar.unpacked",
          relative: relativePath,
          size: fileStats.size,
          read: () => readFile(filePath),
        }),
      );
    }
  }
  await visit(rootDirectory, "");
  return records;
}

function readArchiveRecords(archivePath) {
  return asar
    .listPackage(archivePath)
    .map((entry) => normalizedRelativePath(entry))
    .filter((entry) => {
      const fileStats = asar.statFile(archivePath, entry.slice(1));
      return fileStats.files === undefined;
    })
    .map((relative) => {
      const fileStats = asar.statFile(archivePath, relative.slice(1));
      return createRecord({
        root: "app.asar",
        relative,
        size: fileStats.size,
        read: () => asar.extractFile(archivePath, relative.slice(1)),
      });
    });
}

async function recordHash(record) {
  return createHash("sha256")
    .update(await record.read())
    .digest("hex");
}

async function problemFor(record, reason) {
  return {
    bytes: record.size,
    path: displayPath(record),
    reason,
    sha256: await recordHash(record),
  };
}

async function missingProblem(path, reason) {
  return { path, reason };
}

function recordsAt(records, relative) {
  return records.filter((record) => record.relative === relative);
}

async function validateProfiles(records) {
  const profiles = [];
  const problems = [];
  for (const relative of REQUIRED_PROFILE_PATHS) {
    const matches = recordsAt(records, relative);
    if (matches.length === 0) {
      const path = `app.asar${relative}`;
      profiles.push({ path, exists: false, valid: false });
      problems.push(
        await missingProblem(path, "missing release JavaScript build profile"),
      );
      continue;
    }
    for (const record of matches) {
      let parsed;
      let parseError = false;
      try {
        parsed = JSON.parse((await record.read()).toString("utf8"));
      } catch {
        parseError = true;
      }
      const valid =
        !parseError &&
        parsed?.profile === "release" &&
        parsed?.minify === true &&
        parsed?.sourcemap === false &&
        parsed?.legalComments === "eof";
      profiles.push({
        bytes: record.size,
        legalComments: parseError ? undefined : parsed?.legalComments,
        minify: parseError ? undefined : parsed?.minify,
        path: displayPath(record),
        profile: parseError ? undefined : parsed?.profile,
        sha256: await recordHash(record),
        sourcemap: parseError ? undefined : parsed?.sourcemap,
        valid,
      });
      if (!valid) {
        problems.push(
          await problemFor(record, "JavaScript build profile is not release"),
        );
      }
    }
  }
  return { profiles, problems };
}

async function validateLicenses(records) {
  const checks = [];
  const problems = [];
  for (const relative of REQUIRED_LICENSE_PATHS) {
    const matches = recordsAt(records, relative);
    if (matches.length === 0) {
      const path = `app.asar${relative}`;
      checks.push({ path, exists: false, valid: false });
      problems.push(
        await missingProblem(path, "required bb-LICENSE.txt is missing"),
      );
      continue;
    }
    for (const record of matches) {
      const source = (await record.read()).toString("utf8");
      const valid = LICENSE_MARKERS.every((marker) => source.includes(marker));
      checks.push({
        bytes: record.size,
        path: displayPath(record),
        sha256: await recordHash(record),
        valid,
      });
      if (!valid) {
        problems.push(
          await problemFor(
            record,
            "required bb-LICENSE.txt is not the upstream MIT notice",
          ),
        );
      }
    }
  }
  return { checks, problems };
}

export async function auditReleaseJavaScript(appPath) {
  if (typeof appPath !== "string" || !isAbsolute(appPath)) {
    throw new Error("appPath must be an absolute .app path");
  }
  if (!appPath.endsWith(".app")) {
    throw new Error("appPath must point to a .app bundle");
  }
  const resolvedAppPath = resolve(appPath);
  const resourcesPath = join(resolvedAppPath, "Contents", "Resources");
  const archivePath = join(resourcesPath, "app.asar");
  const unpackedPath = join(resourcesPath, "app.asar.unpacked");
  const archiveStats = await stat(archivePath).catch(() => null);
  if (archiveStats === null || !archiveStats.isFile()) {
    throw new Error(`missing app.asar at ${archivePath}`);
  }

  const archiveRecords = readArchiveRecords(archivePath);
  const unpackedStats = await stat(unpackedPath).catch(() => null);
  const unpackedPresent = unpackedStats?.isDirectory() ?? false;
  const unpackedRecords = await walkUnpacked(unpackedPath);
  const records = [...archiveRecords, ...unpackedRecords].sort((left, right) =>
    displayPath(left).localeCompare(displayPath(right)),
  );
  const sourceMapRecords = records.filter((record) =>
    /\.map$/iu.test(record.relative),
  );
  const privateSourceRecords = records.filter(isPrivateWorkspaceSource);
  const credentialRecords = records.filter(isCredentialRecord);
  const verificationRecords = records.filter(isVerificationRecord);
  const javascriptRecords = records.filter(isJavaScriptRecord);
  const desktopJavaScript = javascriptRecords.filter(isDesktopJavaScript);
  const bbAppJavaScript = javascriptRecords.filter(isBbAppJavaScript);
  const thirdPartyJavaScript = javascriptRecords.filter(
    (record) => !isDesktopJavaScript(record) && !isBbAppJavaScript(record),
  );
  const analyses = new Map();
  for (const record of javascriptRecords) {
    analyses.set(
      record,
      analyzeJavaScript((await record.read()).toString("utf8")),
    );
  }
  const desktopMappings = summarizeMappings(desktopJavaScript, analyses);
  const bbAppMappings = summarizeMappings(bbAppJavaScript, analyses);
  const thirdPartyMappings = summarizeMappings(thirdPartyJavaScript, analyses);
  const legalComments = summarizeLegalComments(javascriptRecords, analyses);
  const ownMappingRecords = [...desktopJavaScript, ...bbAppJavaScript].filter(
    (record) =>
      (analyses.get(record)?.trailingSourceMappingComments.length ?? 0) > 0,
  );
  const ownMappingProblems = await Promise.all(
    ownMappingRecords.map((record) =>
      problemFor(
        record,
        "own JavaScript has a trailing sourceMappingURL comment",
      ),
    ),
  );
  const sourceMapProblems = await Promise.all(
    sourceMapRecords.map((record) =>
      problemFor(record, "source map file is packaged"),
    ),
  );
  const privateSourceProblems = await Promise.all(
    privateSourceRecords.map((record) =>
      problemFor(record, "private workspace source path is packaged"),
    ),
  );
  const credentialProblems = await Promise.all(
    credentialRecords.map((record) =>
      problemFor(record, "credential-like file is packaged"),
    ),
  );
  const verificationProblems = await Promise.all(
    verificationRecords.map((record) =>
      problemFor(record, "verification or turbo artifact is packaged"),
    ),
  );
  const profileResult = await validateProfiles(records);
  const licenseResult = await validateLicenses(records);
  const licenseRecords = records.filter(isLicenseRecord);
  const licensesByKind = {};
  for (const kind of ["LICENSE", "NOTICE", "COPYING"]) {
    licensesByKind[kind] = summarizeRecords(
      licenseRecords.filter((record) => licenseKind(record) === kind),
    );
  }
  const problems = {
    sourceMaps: sourceMapProblems,
    privateWorkspaceSources: privateSourceProblems,
    credentials: credentialProblems,
    verificationLogs: verificationProblems,
    ownSourceMappingURL: ownMappingProblems,
    buildProfiles: profileResult.problems,
    licenses: licenseResult.problems,
  };
  const report = {
    appPath: resolvedAppPath,
    asarPath: archivePath,
    buildProfiles: profileResult.profiles,
    javascript: {
      bbApp: {
        ...summarizeRecords(bbAppJavaScript),
        sourceMappingURL: bbAppMappings,
      },
      desktop: {
        ...summarizeRecords(desktopJavaScript),
        sourceMappingURL: desktopMappings,
      },
      thirdParty: {
        ...summarizeRecords(thirdPartyJavaScript),
        sourceMappingURL: thirdPartyMappings,
      },
    },
    legalComments,
    licenses: {
      ...summarizeRecords(licenseRecords),
      byKind: licensesByKind,
      required: licenseResult.checks,
    },
    problems,
    summary: {
      allFiles: summarizeRecords(records),
      appAsar: summarizeRecords(archiveRecords),
      appAsarUnpacked: {
        present: unpackedPresent,
        ...summarizeRecords(unpackedRecords),
      },
      credentials: summarizeRecords(credentialRecords),
      privateWorkspaceSources: summarizeRecords(privateSourceRecords),
      sourceMaps: summarizeRecords(sourceMapRecords),
      verificationLogs: summarizeRecords(verificationRecords),
    },
    version: 1,
  };
  report.ok = Object.values(problems).every((entries) => entries.length === 0);
  return report;
}

async function runCli() {
  let output;
  try {
    if (process.argv.length !== 3) {
      throw new Error(
        "usage: node audit-release-javascript.mjs /absolute/path/App.app",
      );
    }
    output = await auditReleaseJavaScript(process.argv[2]);
    process.exitCode = output.ok ? 0 : 1;
  } catch (error) {
    output = {
      ok: false,
      version: 1,
      error: error instanceof Error ? error.message : String(error),
    };
    process.exitCode = 1;
  }
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
}

if (
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await runCli();
}

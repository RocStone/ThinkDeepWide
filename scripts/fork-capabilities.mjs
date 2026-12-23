import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const REQUIRED = [
  "Behavior",
  "Regression",
  "Automated checks",
  "Dependencies",
  "Upstream disposition",
];

/** The Markdown capability is the source of truth, not a second feature database. */
export function parseCapabilities(markdown, source) {
  return markdown
    .replaceAll("**", "")
    .split(/^## /m)
    .slice(1)
    .filter((section) => /^- (?:Owning files|Capability ID):/m.test(section))
    .map((section) => {
      const title = section.split("\n")[0].trim();
      const fields = Object.fromEntries(
        [
          ...section.matchAll(
            /^- ([A-Za-z ]+):\s*(.*(?:\n(?!- |## )[^\n]+)*)/gm,
          ),
        ].map((m) => [m[1], m[2].trim()]),
      );
      const id = fields["Capability ID"]?.replaceAll("`", "").trim();
      if (!id || !/^[a-z][a-z0-9-]+$/.test(id))
        throw Error(`Missing or invalid Capability ID: ${source}: ${title}`);
      for (const field of REQUIRED)
        if (!fields[field]) throw Error(`Missing ${field}: ${id}`);
      return {
        id,
        title,
        source,
        behavior: fields.Behavior,
        regression: fields.Regression,
        checks: fields["Automated checks"],
        dependencies: fields.Dependencies,
        disposition: fields["Upstream disposition"],
      };
    });
}

export function loadCapabilities(root) {
  const directory = join(root, "docs/fork-delta");
  const entries = readdirSync(directory)
    .filter((file) => file.endsWith(".md"))
    .sort()
    .flatMap((file) =>
      parseCapabilities(
        readFileSync(join(directory, file), "utf8"),
        `docs/fork-delta/${file}`,
      ),
    );
  if (!entries.length) throw Error("Empty fork capability inventory");
  const seen = new Set();
  for (const entry of entries) {
    if (seen.has(entry.id)) throw Error(`Duplicate Capability ID: ${entry.id}`);
    seen.add(entry.id);
    for (const match of entry.checks.matchAll(
      /`([^`]+\.test\.[cm]?[jt]sx?)`/g,
    )) {
      if (!existsSync(join(root, match[1])))
        throw Error(`Missing capability test: ${entry.id}: ${match[1]}`);
    }
  }
  return entries;
}

export const CAPABILITY_DECISIONS = [
  "retained",
  "reimplemented",
  "upstream",
  "obsolete",
  "unresolved",
];

export function pendingCapabilities(state, tree) {
  return (state.capabilities ?? []).filter(
    (capability) =>
      !state.capabilityReviews?.some(
        (review) =>
          review.id === capability.id &&
          review.tree === tree &&
          review.decision !== "unresolved",
      ),
  );
}

/** Replacement identities are explicit; omission is never an implicit retirement. */
export function resolveRegression(state, tree) {
  const regression = structuredClone(state.regression);
  const replacements =
    state.testReplacements?.tree === tree ? state.testReplacements.items : [];
  const expected = new Set(regression.assertions);
  const froms = new Set();
  for (const item of replacements) {
    const review = state.capabilityReviews?.find(
      (r) => r.id === item.capabilityId && r.tree === tree,
    );
    if (
      !review ||
      !["reimplemented", "upstream", "obsolete"].includes(review.decision)
    )
      throw Error(
        `Test replacement needs a current capability disposition: ${item.capabilityId}`,
      );
    if (!expected.has(item.from) || froms.has(item.from))
      throw Error("Unknown or duplicate replaced test identity");
    froms.add(item.from);
    if (item.to === null) {
      if (review.decision !== "obsolete")
        throw Error(
          "Only an obsolete trigger may retire a test without replacement",
        );
    } else if (
      typeof item.to !== "string" ||
      item.to.split("\0").length !== 2 ||
      item.to.split("\0").some((part) => !part.trim())
    ) {
      throw Error(
        "Replacement needs a test file and assertion identity separated by \\u0000",
      );
    }
    if (!item.reason?.trim() || !item.evidence?.trim())
      throw Error("Test replacement needs behavior equivalence evidence");
  }
  regression.assertions = regression.assertions.flatMap((identity) => {
    const item = replacements.find((r) => r.from === identity);
    return item ? (item.to === null ? [] : [item.to]) : [identity];
  });
  const files = new Set(regression.assertions.map((id) => id.split("\0")[0]));
  const baselineFiles = new Set(
    state.regression.assertions.map((id) => id.split("\0")[0]),
  );
  for (const suite of regression.suites)
    suite.testFiles = suite.testFiles.filter(
      (file) => !baselineFiles.has(file) || files.has(file),
    );
  for (const item of replacements.filter((r) => r.to !== null)) {
    const file = item.to.split("\0")[0];
    if (file.startsWith("/") || file.split("/").includes(".."))
      throw Error("Replacement test must be repository-relative");
    let suite = regression.suites.find((s) =>
      file.startsWith(`${s.packagePath}/`),
    );
    if (!suite && item.suite) {
      if (!file.startsWith(`${item.suite.packagePath}/`))
        throw Error("Replacement suite does not own the target test");
      suite = { ...item.suite, testFiles: [] };
      regression.suites.push(suite);
    }
    if (!suite)
      throw Error(`Replacement must use a baseline test package: ${file}`);
    if (!suite.testFiles.includes(file)) suite.testFiles.push(file);
  }
  regression.suites = regression.suites.filter(
    (suite) => suite.testFiles.length,
  );
  if (state.regression.suites.length && !regression.suites.length)
    throw Error("Cannot retire the entire regression gate");
  return regression;
}

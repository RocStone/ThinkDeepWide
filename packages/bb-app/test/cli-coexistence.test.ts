import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

const product = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as { name: string; bin: Record<string, string> };
const sourceCli = JSON.parse(
  readFileSync(
    new URL("../../../apps/cli/package.json", import.meta.url),
    "utf8",
  ),
) as { bin: Record<string, string> };

describe.skipIf(process.platform === "win32")(
  "public CLI installation coexistence",
  () => {
    it.each(["official-first", "product-first"])(
      "preserves an existing bb command through %s, product upgrade and uninstall",
      (order) => {
        expect(product.bin).not.toHaveProperty("bb");
        expect(sourceCli.bin).not.toHaveProperty("bb");
        expect(product.bin.tdw).toBeDefined();
        expect(sourceCli.bin.tdw).toBeDefined();
        const root = mkdtempSync(join(tmpdir(), "tdw-cli-coexistence-"));
        const prefix = join(root, "prefix");
        const userConfig = join(root, "npmrc");
        writeFileSync(userConfig, "");
        const makePackage = (
          folder: string,
          name: string,
          version: string,
          bin: Record<string, string>,
        ) => {
          const directory = join(root, folder);
          mkdirSync(directory);
          writeFileSync(
            join(directory, "package.json"),
            JSON.stringify({ name, version, bin }),
          );
          for (const [command, relativePath] of Object.entries(bin)) {
            const path = join(directory, relativePath);
            mkdirSync(dirname(path), { recursive: true });
            writeFileSync(
              path,
              `#!/usr/bin/env node\nprocess.stdout.write(${JSON.stringify(`${name}@${version}:${command}`)});\n`,
            );
            chmodSync(path, 0o755);
          }
          return directory;
        };
        const npm = (...args: string[]) =>
          execFileSync(
            "npm",
            [
              "--prefix",
              prefix,
              "--cache",
              join(root, "cache"),
              "--userconfig",
              userConfig,
              "--global",
              "--offline",
              "--ignore-scripts",
              "--no-audit",
              "--no-fund",
              ...args,
            ],
            { encoding: "utf8", timeout: 20_000, stdio: "pipe" },
          );
        const command = (name: string) =>
          join(
            prefix,
            process.platform === "win32" ? "" : "bin",
            name + (process.platform === "win32" ? ".cmd" : ""),
          );
        const invoke = (name: string) =>
          execFileSync(command(name), { encoding: "utf8", timeout: 5_000 });
        try {
          const official = makePackage(
            "official",
            "official-bb-command-fixture",
            "1.0.0",
            { bb: "cli.js" },
          );
          const first = makePackage(
            "product-v1",
            product.name,
            "1.0.0",
            product.bin,
          );
          const second = makePackage(
            "product-v2",
            product.name,
            "2.0.0",
            product.bin,
          );
          for (const path of order === "official-first"
            ? [official, first]
            : [first, official])
            npm("install", path);
          const officialTarget = realpathSync(command("bb"));
          expect(invoke("bb")).toBe("official-bb-command-fixture@1.0.0:bb");
          expect(invoke("tdw")).toBe(`${product.name}@1.0.0:tdw`);
          npm("install", second);
          expect(invoke("tdw")).toBe(`${product.name}@2.0.0:tdw`);
          expect(realpathSync(command("bb"))).toBe(officialTarget);
          const upgradedOfficial = makePackage(
            "official-v2",
            "official-bb-command-fixture",
            "2.0.0",
            { bb: "cli.js" },
          );
          npm("install", upgradedOfficial);
          expect(invoke("bb")).toBe("official-bb-command-fixture@2.0.0:bb");
          expect(invoke("tdw")).toBe(`${product.name}@2.0.0:tdw`);
          npm("uninstall", "official-bb-command-fixture");
          expect(existsSync(command("bb"))).toBe(false);
          expect(invoke("tdw")).toBe(`${product.name}@2.0.0:tdw`);
          npm("install", official);
          npm("uninstall", product.name);
          expect(existsSync(command("tdw"))).toBe(false);
          expect(realpathSync(command("bb"))).toBe(officialTarget);
          expect(invoke("bb")).toBe("official-bb-command-fixture@1.0.0:bb");
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      },
      60_000,
    );
  },
);

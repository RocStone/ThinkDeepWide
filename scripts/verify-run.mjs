import { spawn, spawnSync } from "node:child_process";
import { constants } from "node:fs";
import {
  access,
  stat,
  mkdir,
  readFile,
  writeFile,
  rename,
  rm,
  open,
} from "node:fs/promises";
import path from "node:path";

const usage = `用法：
  scripts/dev-node node scripts/verify-run.mjs survey <批次标识> -- <命令> [参数…]
  scripts/dev-node node scripts/verify-run.mjs assess <问题标识> <运行编号> <same-problem|other-problem|unresolved> <原因与证据>
  scripts/dev-node node scripts/verify-run.mjs run <原子问题标识> [--require-executable=<路径>] -- <命令> [参数…]
  scripts/dev-node node scripts/verify-run.mjs protocol <问题标识> <codex-app-server绝对路径>
  scripts/dev-node node scripts/verify-run.mjs status <问题标识>
  scripts/dev-node node scripts/verify-run.mjs renew <问题标识> <用户允许继续的原因>
run 用于修复一个原子问题；survey 用于全量发现问题，不累计重试预算。
失败后由 Agent 阅读证据，用 assess 确认是否仍因同一问题失败，脚本不从退出码猜测根因。
只有 same-problem 的失败累计 3 次，或这些失败运行累计 30 分钟后暂停。
成功检查和命令间空闲不消耗预算；是否取得有效进展仍由 Agent 判断。
脚本不自动重试、不强杀超时任务；真实验收必须自行保证 finally 清理。
日志只保存在本地 Git 目录中；summary 不解析日志里的错误词，也不证明产品验收通过。`;

function sharesVitestArgumentsWithTypecheck(command) {
  for (let turbo = 0; turbo < command.length - 1; turbo++) {
    if (command[turbo] !== "turbo" || command[turbo + 1] !== "run") continue;
    const firstOption = command
      .slice(turbo + 2)
      .findIndex((argument) => argument.startsWith("-"));
    const tasks = command.slice(
      turbo + 2,
      firstOption < 0 ? command.length : turbo + 2 + firstOption,
    );
    const separator = command.indexOf("--", turbo + 2);
    if (
      tasks.includes("test") &&
      tasks.includes("typecheck") &&
      separator >= 0 &&
      separator < command.length - 1
    )
      return true;
  }
  return false;
}

async function main() {
  let [mode, key, ...args] = process.argv.slice(2);
  const protocolGate = mode === "protocol";
  if (protocolGate) {
    if (args.length !== 1 || !path.isAbsolute(args[0])) throw Error(usage);
    process.env.BB_CODEX_APP_SERVER_PATH = args[0];
    process.env.BB_RUN_CODEX_PROTOCOL_GATE = "1";
    args = [
      `--require-executable=${args[0]}`,
      "--",
      "scripts/dev-node",
      "pnpm",
      "exec",
      "turbo",
      "run",
      "test:integration",
      "--filter=@bb/agent-runtime",
      "--",
      "src/integration.modified-codex-cache-gate.test.ts",
      "-t",
      "direct Gate manifest and isolated storage|direct modified Codex protocol and cleanup Gate",
    ];
    mode = "run";
  }
  if (mode === "--help" || mode === "-h") {
    console.log(usage);
    return;
  }
  if (
    !["run", "survey", "assess", "status", "renew"].includes(mode) ||
    !/^[a-z0-9][a-z0-9-]{2,95}$/.test(key ?? "")
  )
    throw Error(usage);
  const git = spawnSync(
    "git",
    ["rev-parse", "--git-path", "roc-verification"],
    { encoding: "utf8" },
  );
  if (git.status !== 0) throw Error("必须在 Git 工作区内运行");
  const directory = path.resolve(git.stdout.trim(), key);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const statePath = path.join(directory, "state.json");
  const lockPath = path.join(directory, "running");
  const readState = async () => {
    try {
      return JSON.parse(await readFile(statePath, "utf8"));
    } catch (error) {
      if (error.code === "ENOENT")
        return { epoch: 1, startedAt: null, runs: [] };
      throw error;
    }
  };
  if (mode === "status") {
    console.log(JSON.stringify({ key, ...(await readState()) }, null, 2));
    return;
  }
  try {
    await mkdir(lockPath);
  } catch (error) {
    if (error.code === "EEXIST")
      throw Error(
        `该问题已有运行或中断锁：${lockPath}；先核对进程，不要并发重跑`,
      );
    throw error;
  }
  try {
    await writeFile(path.join(lockPath, "pid"), String(process.pid));
    const state = await readState();
    const save = async () => {
      await writeFile(`${statePath}.tmp`, JSON.stringify(state, null, 2), {
        mode: 0o600,
      });
      await rename(`${statePath}.tmp`, statePath);
    };
    const runs = state.runs.filter((run) => run.epoch === state.epoch);
    const assessment = (run) => run.assessments?.at(-1)?.outcome;
    const problemRuns = runs.filter((run) => run.scope === "problem");
    const failures = problemRuns.filter(
      (run) => run.status === "failed" && assessment(run) === "same-problem",
    );
    const pending = problemRuns.filter(
      (run) =>
        run.status === "failed" &&
        (!assessment(run) || assessment(run) === "unresolved"),
    );
    const failedDurationMs = failures.reduce(
      (sum, run) => sum + (run.durationMs ?? 0),
      0,
    );
    const budgetExpired =
      failures.length >= 3 || failedDurationMs >= 30 * 60_000;
    if (mode === "assess") {
      const [runNumber, outcome, evidence] = args;
      const record = state.runs[Number(runNumber) - 1];
      if (
        args.length !== 3 ||
        !/^[1-9][0-9]*$/.test(runNumber ?? "") ||
        !record ||
        record.status !== "failed" ||
        !["same-problem", "other-problem", "unresolved"].includes(outcome) ||
        !evidence?.trim()
      )
        throw Error("assess 需要失败运行的编号、归因结论及原因与证据");
      if (outcome === "same-problem" && record.scope !== "problem")
        throw Error(
          "全量发现或旧版运行没有原子问题范围；不能直接计入同一问题预算，请为具体问题建立定向运行",
        );
      record.assessments ??= [];
      record.assessments.push({
        at: new Date().toISOString(),
        outcome,
        evidence,
      });
      await save();
      console.log(
        JSON.stringify({ key, runNumber: Number(runNumber), ...record }),
      );
      return;
    }
    if (mode === "renew") {
      if (args.length !== 1 || !args[0].trim())
        throw Error("renew 必须记录用户允许继续的原因；不得自行清空预算");
      if (pending.length > 0)
        throw Error("renew 前必须完成当前原子问题的失败归因");
      if (!budgetExpired)
        throw Error("当前原子问题尚未达到暂停阈值，不能 renew");
      state.renewals ??= [];
      state.renewals.push({
        at: new Date().toISOString(),
        reason: args[0],
        previousEpoch: state.epoch,
      });
      state.epoch++;
      state.startedAt = null;
      await save();
      console.log(
        JSON.stringify({ key, status: "renewed", epoch: state.epoch }),
      );
      return;
    }
    const separator = args.indexOf("--");
    if (separator < 0 || separator === args.length - 1) throw Error(usage);
    const requirements = args.slice(0, separator);
    if (
      requirements.some(
        (arg) =>
          !arg.startsWith("--require-executable=") ||
          arg === "--require-executable=",
      )
    )
      throw Error(usage);
    for (const requirement of requirements) {
      const file = requirement.slice("--require-executable=".length);
      try {
        await access(file, constants.X_OK);
        if (!(await stat(file)).isFile()) throw Error("not a file");
      } catch {
        console.log(
          JSON.stringify({
            key,
            status: "preflight-failed",
            missingExecutable: file,
          }),
        );
        process.exitCode = 2;
        return;
      }
    }
    const command = args.slice(separator + 1);
    if (sharesVitestArgumentsWithTypecheck(command)) {
      console.log(
        JSON.stringify({
          key,
          status: "preflight-failed",
          preflight: "turbo-shared-vitest-arguments",
          message:
            "Turbo 会把 -- 后的 Vitest 参数同时传给 test 和 typecheck；请分别运行 Turbo test 和 Turbo typecheck。",
        }),
      );
      process.exitCode = 2;
      return;
    }
    const scope = mode === "survey" ? "survey" : "problem";
    const conflictingScope = state.runs.find(
      (run) => run.scope && run.scope !== scope,
    )?.scope;
    if (conflictingScope) {
      console.log(
        JSON.stringify({
          key,
          status: "scope-conflict",
          requestedScope: scope,
          existingScope: conflictingScope,
          next: "survey 批次和原子问题必须使用不同标识，不能在同一记录中混用",
        }),
      );
      process.exitCode = 2;
      return;
    }
    const scopedRuns = runs.filter((run) => run.scope === scope);
    if (mode === "run" && pending.length > 0) {
      console.log(
        JSON.stringify({
          key,
          status: "assessment-required",
          runNumbers: pending.map((run) => state.runs.indexOf(run) + 1),
          next: "先核对失败原因并 assess；未确认原因不算同一问题，也不能盲目重跑",
        }),
      );
      process.exitCode = 2;
      return;
    }
    const now = Date.now();
    if (mode === "run" && budgetExpired) {
      console.log(
        JSON.stringify({
          key,
          status: "paused",
          attempts: problemRuns.length,
          failures: failures.length,
          failedDurationMs,
          next: "保存发现，转做独立工作；汇报取舍后由用户决定是否 renew",
        }),
      );
      process.exitCode = 3;
      return;
    }
    state.startedAt ??= now;
    const runNumber = state.runs.length + 1;
    const logPath = path.join(directory, `${runNumber}.log`);
    const record = {
      epoch: state.epoch,
      scope,
      command,
      startedAt: new Date(now).toISOString(),
      status: "running",
      logPath,
    };
    state.runs.push(record);
    await save();
    const log = await open(logPath, "wx", 0o600);
    const reportPath = path.join(directory, `${runNumber}.vitest.json`);
    if (protocolGate)
      command.push("--reporter=json", `--outputFile=${reportPath}`);
    try {
      const child = spawn(command[0], command.slice(1), {
        shell: false,
        stdio: ["ignore", log.fd, log.fd],
      });
      let requestedSignal;
      const interrupt = () => {
        requestedSignal = "SIGINT";
        child.kill(requestedSignal);
      };
      const terminate = () => {
        requestedSignal = "SIGTERM";
        child.kill(requestedSignal);
      };
      process.on("SIGINT", interrupt);
      process.on("SIGTERM", terminate);
      let launchError;
      child.on("error", (error) => {
        launchError = error.code ?? "spawn-error";
      });
      const result = await new Promise((resolve) =>
        child.once("close", (code, signal) => resolve({ code, signal })),
      );
      process.off("SIGINT", interrupt);
      process.off("SIGTERM", terminate);
      Object.assign(record, {
        status: requestedSignal
          ? "interrupted"
          : launchError
            ? "launch-failed"
            : result.code === 0
              ? "passed"
              : "failed",
        exitCode: result.code,
        signal: result.signal,
        requestedSignal,
        launchError,
        durationMs: Date.now() - now,
      });
      process.exitCode = requestedSignal
        ? 1
        : launchError
          ? 2
          : result.code === 0
            ? 0
            : 1;
    } finally {
      await log.close();
    }
    if (protocolGate && record.status === "passed") {
      try {
        const report = JSON.parse(await readFile(reportPath, "utf8"));
        const assertions = report.testResults.flatMap(
          (suite) => suite.assertionResults,
        );
        const protocol = assertions.filter((item) =>
          item.fullName.startsWith(
            "direct modified Codex protocol and cleanup Gate ",
          ),
        );
        if (
          report.success !== true ||
          protocol.length !== 1 ||
          protocol[0].status !== "passed"
        )
          throw Error("协议检查没有实际通过；全部跳过不算成功");
        record.tests = {
          passed: report.numPassedTests,
          failed: report.numFailedTests,
          pending: report.numPendingTests,
        };
        record.reportPath = reportPath;
      } catch (error) {
        record.status = "failed";
        record.verificationError = error.message;
        process.exitCode = 1;
      }
    }
    await save();
    console.log(
      JSON.stringify({
        key,
        runNumber,
        ...record,
        attempts: scopedRuns.length + 1,
        failures: failures.length,
        failedDurationMs,
        assessmentRequired:
          record.scope === "problem" && record.status === "failed",
        budgetExpired,
      }),
    );
  } finally {
    await rm(lockPath, { recursive: true });
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 2;
});

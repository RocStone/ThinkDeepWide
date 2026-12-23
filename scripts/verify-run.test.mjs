import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  existsSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const script = fileURLToPath(new URL("./verify-run.mjs", import.meta.url));
function fixture(t) {
  const cwd = mkdtempSync(path.join(tmpdir(), "verify-run-test-"));
  assert.equal(spawnSync("git", ["init", "-q", cwd]).status, 0);
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return {
    cwd,
    state: path.join(cwd, ".git/roc-verification/problem-one/state.json"),
    run: (...args) =>
      spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8" }),
  };
}

test("跨进程保留三次失败，第四次拒绝，续期保留原记录", (t) => {
  const f = fixture(t);
  for (let i = 0; i < 3; i++) {
    assert.equal(
      f.run(
        "run",
        "problem-one",
        "--",
        process.execPath,
        "-e",
        "process.exit(1)",
      ).status,
      1,
    );
    assert.equal(
      f.run(
        "assess",
        "problem-one",
        String(i + 1),
        "same-problem",
        "定向断言仍因同一字段缺失失败",
      ).status,
      0,
    );
  }
  const blocked = f.run(
    "run",
    "problem-one",
    "--",
    process.execPath,
    "-e",
    "throw Error('must not run')",
  );
  assert.equal(blocked.status, 3);
  assert.equal(JSON.parse(blocked.stdout).status, "paused");
  assert.equal(f.run("renew", "problem-one", "用户批准新的诊断方向").status, 0);
  assert.equal(
    f.run("run", "problem-one", "--", process.execPath, "-e", "").status,
    0,
  );
  const state = JSON.parse(readFileSync(f.state, "utf8"));
  assert.equal(state.runs.length, 4);
  assert.equal(state.renewals.length, 1);
});

test("缺少可执行文件时不启动命令，不消耗执行次数", (t) => {
  const f = fixture(t);
  const result = f.run(
    "run",
    "problem-one",
    "--require-executable=/no-such-test-program",
    "--",
    process.execPath,
    "-e",
    "throw Error('must not run')",
  );
  assert.equal(result.status, 2);
  assert.equal(JSON.parse(result.stdout).status, "preflight-failed");
  const state = JSON.parse(f.run("status", "problem-one").stdout);
  assert.equal(state.runs.length, 0);
});

test("Turbo 同时运行 test 和 typecheck 时拒绝共享 Vitest 参数", (t) => {
  const f = fixture(t);
  const result = f.run(
    "run",
    "problem-one",
    "--",
    "scripts/dev-node",
    "pnpm",
    "exec",
    "turbo",
    "run",
    "test",
    "typecheck",
    "--filter=@bb/scripts",
    "--",
    "test/verify-workflow.test.mjs",
    "--reporter=json",
  );
  assert.equal(result.status, 2);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.status, "preflight-failed");
  assert.equal(summary.preflight, "turbo-shared-vitest-arguments");
  assert.match(summary.message, /分别运行 Turbo test 和 Turbo typecheck/);
  const state = JSON.parse(f.run("status", "problem-one").stdout);
  assert.equal(state.runs.length, 0);
});

test("日志中的旧错误不覆盖真实退出状态，命令参数不经过 shell", (t) => {
  const f = fixture(t);
  const result = f.run(
    "run",
    "problem-one",
    "--",
    process.execPath,
    "-e",
    "console.log('old command failed with exit code 1'); console.log(process.argv[1])",
    "$(touch accidental)",
  );
  assert.equal(result.status, 0);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.status, "passed");
  assert.match(readFileSync(summary.logPath, "utf8"), /\$\(touch accidental\)/);
});

test("累计失败命令半小时后暂停，不计成功和空闲时间", (t) => {
  const f = fixture(t);
  assert.equal(
    f.run("run", "problem-one", "--", process.execPath, "-e", "").status,
    0,
  );
  const state = JSON.parse(readFileSync(f.state, "utf8"));
  state.startedAt = Date.now() - 31 * 60_000;
  state.runs[0].durationMs = 31 * 60_000;
  writeFileSync(f.state, JSON.stringify(state));
  assert.equal(
    f.run("run", "problem-one", "--", process.execPath, "-e", "").status,
    0,
  );
  state.runs[0].status = "failed";
  state.runs[0].assessments = [
    { outcome: "same-problem", evidence: "相同失败" },
  ];
  writeFileSync(f.state, JSON.stringify(state));
  assert.equal(
    f.run("run", "problem-one", "--", process.execPath, "-e", "").status,
    3,
  );
});

test("启动失败保存明确结果并释放锁", (t) => {
  const f = fixture(t);
  const result = f.run("run", "problem-one", "--", path.join(f.cwd, "absent"));
  assert.equal(result.status, 2);
  assert.equal(JSON.parse(result.stdout).status, "launch-failed");
  assert.equal(
    f.run("run", "problem-one", "--", process.execPath, "-e", "").status,
    0,
  );
});

test("已有运行锁时拒绝启动，不替其他任务清理锁", (t) => {
  const f = fixture(t);
  const lock = path.join(f.cwd, ".git/roc-verification/problem-one/running");
  mkdirSync(lock, { recursive: true });
  assert.equal(
    f.run("run", "problem-one", "--", process.execPath, "-e", "").status,
    2,
  );
  assert.equal(existsSync(lock), true);
});

test("收到终止请求后等待子进程清理，即使子进程返回零也不报通过", async (t) => {
  const f = fixture(t);
  const code =
    "const fs=require('node:fs'); process.on('SIGTERM',()=>{fs.writeFileSync('cleaned','yes');process.exit(0)});fs.writeFileSync('ready','yes');setInterval(()=>{},1000)";
  const child = spawn(
    process.execPath,
    [script, "run", "problem-one", "--", process.execPath, "-e", code],
    { cwd: f.cwd, stdio: ["ignore", "pipe", "pipe"] },
  );
  t.after(() => child.kill("SIGTERM"));
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  const done = new Promise((resolve) => child.on("close", resolve));
  for (let i = 0; i < 100 && !existsSync(path.join(f.cwd, "ready")); i++)
    await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(existsSync(path.join(f.cwd, "ready")), true);
  child.kill("SIGTERM");
  assert.equal(await done, 1);
  assert.equal(existsSync(path.join(f.cwd, "cleaned")), true);
  assert.equal(JSON.parse(output).status, "interrupted");
});

test("成功检查不耗尽失败预算，也不清除其他失败记录", (t) => {
  const f = fixture(t);
  assert.equal(
    f.run("run", "problem-one", "--", process.execPath, "-e", "process.exit(1)")
      .status,
    1,
  );
  assert.equal(
    f.run("assess", "problem-one", "1", "same-problem", "仍是同一失败断言")
      .status,
    0,
  );
  for (let i = 0; i < 4; i++) {
    const result = f.run(
      "run",
      "problem-one",
      "--",
      process.execPath,
      "-e",
      "",
    );
    assert.equal(result.status, 0);
    assert.equal(JSON.parse(result.stdout).failures, 1);
  }
});

test("协议入口拒绝全部跳过，并汇总实际通过的报告", (t) => {
  const f = fixture(t);
  mkdirSync(path.join(f.cwd, "scripts"));
  const launcher = path.join(f.cwd, "scripts/dev-node");
  const writeLauncher = (status) =>
    writeFileSync(
      launcher,
      `#!${process.execPath}\nconst fs = require('node:fs'); const output = process.argv.find(x => x.startsWith('--outputFile=')).slice(13); fs.writeFileSync(output, JSON.stringify({success:true,numPassedTests:${status === "passed" ? 1 : 0},numFailedTests:0,numPendingTests:${status === "passed" ? 0 : 1},testResults:[{assertionResults:[{fullName:'direct modified Codex protocol and cleanup Gate validates protocol',status:'${status}'}]}]}));`,
      { mode: 0o700 },
    );
  writeLauncher("pending");
  const skipped = f.run("protocol", "problem-one", process.execPath);
  assert.equal(skipped.status, 1);
  assert.equal(JSON.parse(skipped.stdout).status, "failed");
  assert.equal(
    f.run(
      "assess",
      "problem-one",
      "1",
      "other-problem",
      "测试启动器提供的报告全跳过，未执行目标协议断言",
    ).status,
    0,
  );
  writeLauncher("passed");
  const passed = f.run("protocol", "problem-one", process.execPath);
  assert.equal(passed.status, 0);
  assert.deepEqual(JSON.parse(passed.stdout).tests, {
    passed: 1,
    failed: 0,
    pending: 0,
  });
});

test("全量发现三个不同故障不会耗尽任何原子问题的预算", (t) => {
  const f = fixture(t);
  for (const cause of ["Connect URL", "demo fixture", "SDK facade"]) {
    const r = f.run(
      "survey",
      "batch-one",
      "--",
      process.execPath,
      "-e",
      `throw Error(${JSON.stringify(cause)})`,
    );
    assert.equal(r.status, 1);
    assert.equal(JSON.parse(r.stdout).failures, 0);
  }
  assert.equal(
    f.run(
      "assess",
      "batch-one",
      "1",
      "same-problem",
      "不能把批次当成一个问题",
    ).status,
    2,
  );
  assert.equal(
    f.run("run", "problem-one", "--", process.execPath, "-e", "").status,
    0,
  );
});

test("定向失败必须先归因，其他原因不计数，修正归因保留历史", (t) => {
  const f = fixture(t);
  const run = () =>
    f.run(
      "run",
      "problem-one",
      "--",
      process.execPath,
      "-e",
      "process.exit(1)",
    );
  assert.equal(run().status, 1);
  const pending = run();
  assert.equal(pending.status, 2);
  assert.equal(JSON.parse(pending.stdout).status, "assessment-required");
  assert.equal(
    f.run("assess", "problem-one", "1", "unresolved", "尚待检查日志").status,
    0,
  );
  assert.equal(run().status, 2);
  assert.equal(
    f.run("assess", "problem-one", "1", "same-problem", "初步归于缺失字段")
      .status,
    0,
  );
  assert.equal(
    f.run(
      "assess",
      "problem-one",
      "1",
      "other-problem",
      "日志显示依赖启动失败，目标断言没有执行",
    ).status,
    0,
  );
  const next = run();
  assert.equal(next.status, 1);
  assert.equal(JSON.parse(next.stdout).failures, 0);
  const state = JSON.parse(readFileSync(f.state, "utf8"));
  assert.equal(state.runs[0].assessments.length, 3);
});

test("不同原子问题互不阻塞，旧版未归因记录不会被自动认作相同根因", (t) => {
  const f = fixture(t);
  for (let i = 1; i <= 3; i++) {
    assert.equal(
      f.run(
        "run",
        "problem-one",
        "--",
        process.execPath,
        "-e",
        "process.exit(1)",
      ).status,
      1,
    );
    assert.equal(
      f.run(
        "assess",
        "problem-one",
        String(i),
        "same-problem",
        "同一目标断言仍失败",
      ).status,
      0,
    );
  }
  assert.equal(
    f.run("run", "problem-two", "--", process.execPath, "-e", "").status,
    0,
  );
  const conflict = f.run(
    "survey",
    "problem-one",
    "--",
    process.execPath,
    "-e",
    "",
  );
  assert.equal(conflict.status, 2);
  assert.equal(
    JSON.parse(conflict.stdout).status,
    "scope-conflict",
  );
  const state = JSON.parse(readFileSync(f.state, "utf8"));
  for (const record of state.runs) {
    delete record.scope;
    delete record.assessments;
  }
  writeFileSync(f.state, JSON.stringify(state));
  assert.equal(
    f.run("run", "problem-one", "--", process.execPath, "-e", "").status,
    0,
  );
});

test("同一标识不能混用全量发现和原子问题，输出给出 assess 运行编号", (t) => {
  const f = fixture(t);
  const survey = f.run(
    "survey",
    "problem-one",
    "--",
    process.execPath,
    "-e",
    "",
  );
  assert.equal(survey.status, 0);
  const surveySummary = JSON.parse(survey.stdout);
  assert.equal(surveySummary.scope, "survey");
  assert.equal(surveySummary.attempts, 1);
  assert.equal(surveySummary.runNumber, 1);
  const run = f.run("run", "problem-one", "--", process.execPath, "-e", "");
  assert.equal(run.status, 2);
  assert.deepEqual(JSON.parse(run.stdout), {
    key: "problem-one",
    status: "scope-conflict",
    requestedScope: "problem",
    existingScope: "survey",
    next: "survey 批次和原子问题必须使用不同标识，不能在同一记录中混用",
  });
  const state = JSON.parse(readFileSync(f.state, "utf8"));
  assert.equal(state.runs.length, 1);

  const atomic = fixture(t);
  const failed = atomic.run(
    "run",
    "problem-one",
    "--",
    process.execPath,
    "-e",
    "process.exit(1)",
  );
  assert.equal(failed.status, 1);
  const failedSummary = JSON.parse(failed.stdout);
  assert.equal(failedSummary.scope, "problem");
  assert.equal(failedSummary.attempts, 1);
  assert.equal(failedSummary.runNumber, 1);
  assert.equal(
    atomic.run(
      "assess",
      "problem-one",
      String(failedSummary.runNumber),
      "same-problem",
      "测试模拟原子目标断言失败",
    ).status,
    0,
  );
});

test("renew 只允许已暂停且已完成归因的原子问题", (t) => {
  const f = fixture(t);
  const fail = () =>
    f.run(
      "run",
      "problem-one",
      "--",
      process.execPath,
      "-e",
      "process.exit(1)",
    );
  const assess = (runNumber, outcome = "same-problem") =>
    f.run(
      "assess",
      "problem-one",
      String(runNumber),
      outcome,
      "定向断言的归因记录",
    );

  assert.equal(fail().status, 1);
  assert.equal(assess(1).status, 0);
  const beforeThreshold = f.run("renew", "problem-one", "用户允许继续");
  assert.equal(beforeThreshold.status, 2);
  assert.match(beforeThreshold.stderr, /尚未达到暂停阈值/);

  assert.equal(fail().status, 1);
  assert.equal(assess(2).status, 0);
  assert.equal(fail().status, 1);
  const pending = f.run("renew", "problem-one", "用户允许继续");
  assert.equal(pending.status, 2);
  assert.match(pending.stderr, /必须完成当前原子问题的失败归因/);
  assert.equal(assess(3).status, 0);
  assert.equal(f.run("renew", "problem-one", "用户允许继续").status, 0);
  const state = JSON.parse(readFileSync(f.state, "utf8"));
  assert.equal(state.epoch, 2);
  assert.equal(state.renewals.length, 1);
});

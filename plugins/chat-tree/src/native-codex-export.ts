import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { basename } from "node:path";
import { createInterface } from "node:readline";
import { z } from "zod";

interface NativeCodexExportInput {
  command: string;
  args: readonly string[];
  cwd: string;
  title: string;
  turns: readonly { prompt: string; response: string }[];
  env: NodeJS.ProcessEnv;
  signal?: AbortSignal;
}

const importedSchema = z.object({ threadId: z.string().uuid() });
const projectSchema = z.object({
  id: z.string().min(1),
  roots: z.array(z.object({ path: z.string() })),
});
const projectPageSchema = z.object({
  data: z.array(projectSchema),
  nextCursor: z.string().nullable(),
});
const projectMembershipSchema = z.object({
  thread: z.object({
    id: z.string(),
    cwd: z.string(),
    projectId: z.string(),
  }),
});
const threadItemSchema = z.object({ type: z.string() }).passthrough();
const userMessageSchema = z.object({
  type: z.literal("userMessage"),
  content: z.array(z.object({ type: z.literal("text"), text: z.string() })),
});
const agentMessageSchema = z.object({
  type: z.literal("agentMessage"),
  text: z.string(),
});
const threadReadSchema = z.object({
  thread: z.object({
    id: z.string(),
    path: z.string().min(1),
    preview: z.string().min(1),
    turns: z.array(z.object({ items: z.array(threadItemSchema) })),
  }),
});

function assertImportedTurnText(
  turns: z.infer<typeof threadReadSchema>["thread"]["turns"],
  expectedTurns: NativeCodexExportInput["turns"],
) {
  for (const [index, expected] of expectedTurns.entries()) {
    const items = turns[index]!.items;
    const userMessages = items
      .filter((item) => item.type === "userMessage")
      .map((item) => userMessageSchema.parse(item));
    const agentMessages = items
      .filter((item) => item.type === "agentMessage")
      .map((item) => agentMessageSchema.parse(item));
    const userMessage = userMessages[0];
    const agentMessage = agentMessages[0];
    if (
      userMessages.length !== 1 ||
      userMessage?.content.length !== 1 ||
      userMessage.content[0]?.text !== expected.prompt ||
      agentMessages.length !== 1 ||
      agentMessage?.text !== expected.response
    ) {
      throw new Error(
        `Codex did not reconstruct imported message text for turn ${index + 1}.`,
      );
    }
  }
}

async function ensureCodexProject(
  call: (method: string, params: object) => Promise<unknown>,
  cwd: string,
  signal: AbortSignal | undefined,
): Promise<string> {
  let cursor: string | null = null;
  const cursors = new Set<string>();
  do {
    signal?.throwIfAborted();
    const page = projectPageSchema.parse(
      await call("project/list", { cursor, limit: 100 }),
    );
    const project = page.data.find((entry) =>
      entry.roots.some((root) => root.path === cwd),
    );
    if (project) return project.id;
    cursor = page.nextCursor;
    if (cursor !== null) {
      if (cursors.has(cursor)) {
        throw new Error("Codex repeated a project list cursor.");
      }
      cursors.add(cursor);
    }
  } while (cursor !== null);
  signal?.throwIfAborted();
  const { project } = z.object({ project: projectSchema }).parse(
    await call("project/create", {
      name: basename(cwd) || cwd,
      roots: [{ path: cwd }],
      idempotencyKey: `thinkdeepwide-native-export:${createHash("sha256").update(cwd).digest("hex")}`,
    }),
  );
  if (!project.roots.some((root) => root.path === cwd)) {
    throw new Error("Codex did not register the selected project directory.");
  }
  return project.id;
}

export async function importCodexConversation(
  input: NativeCodexExportInput,
): Promise<{ sessionId: string }> {
  input.signal?.throwIfAborted();
  const child = spawn(input.command, [...input.args], {
    cwd: input.cwd,
    env: input.env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const reader = createInterface({ input: child.stdout });
  let sequence = 0;
  let sessionId: string | null = null;
  let closing = false;
  const pending = new Map<
    number,
    {
      resolve(value: unknown): void;
      reject(error: Error): void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  const rejectPending = (error: Error) => {
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    pending.clear();
  };
  child.stderr.resume();
  child.on("error", rejectPending);
  child.on("exit", () => {
    if (!closing)
      rejectPending(
        new Error("Codex export process exited before completing its request."),
      );
  });
  reader.on("line", (line) => {
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      return;
    }
    const parsed = z
      .object({
        id: z.number(),
        result: z.unknown().optional(),
        error: z.object({ message: z.string() }).optional(),
      })
      .safeParse(value);
    if (!parsed.success) return;
    const request = pending.get(parsed.data.id);
    if (request === undefined) return;
    pending.delete(parsed.data.id);
    clearTimeout(request.timer);
    if (parsed.data.error)
      request.reject(
        new Error(
          parsed.data.error.message.includes("unknown variant `thread/import`")
            ? "The configured Codex engine does not support native conversation import."
            : "Codex could not complete native conversation export.",
        ),
      );
    else request.resolve(parsed.data.result);
  });
  const call = (method: string, params: object): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Codex export timed out during ${method}.`));
      }, 30_000);
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`,
        (error) => {
          if (error) rejectPending(error);
        },
      );
    });
  try {
    await call("initialize", {
      clientInfo: { name: "thinkdeepwide-native-export", version: "1.0.0" },
      capabilities: { experimentalApi: true },
    });
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", method: "initialized", params: {} })}\n`,
    );
    input.signal?.throwIfAborted();
    const imported = importedSchema.parse(
      await call("thread/import", {
        cwd: input.cwd,
        title: input.title,
        turns: input.turns,
      }),
    );
    sessionId = imported.threadId;
    input.signal?.throwIfAborted();
    const read = threadReadSchema.parse(
      await call("thread/read", { threadId: sessionId, includeTurns: true }),
    );
    if (
      read.thread.id !== sessionId ||
      read.thread.turns.length !== input.turns.length
    ) {
      throw new Error(
        "Codex did not reconstruct every imported conversation turn.",
      );
    }
    assertImportedTurnText(read.thread.turns, input.turns);
    const projectId = await ensureCodexProject(call, input.cwd, input.signal);
    input.signal?.throwIfAborted();
    await call("thread/metadata/update", { threadId: sessionId, projectId });
    const membership = projectMembershipSchema.parse(
      await call("thread/read", { threadId: sessionId, includeTurns: false }),
    );
    if (
      membership.thread.id !== sessionId ||
      membership.thread.cwd !== input.cwd ||
      membership.thread.projectId !== projectId
    ) {
      throw new Error(
        "Codex did not retain the imported conversation's project.",
      );
    }
    const listing = z
      .object({ data: z.array(z.object({ id: z.string() })) })
      .parse(
        await call("thread/list", {
          cwd: input.cwd,
          projectId,
          limit: 100,
          sortKey: "created_at",
          archived: false,
          sourceKinds: [],
          useStateDbOnly: true,
        }),
      );
    if (!listing.data.some((thread) => thread.id === sessionId)) {
      throw new Error(
        "Codex did not list the imported conversation in the selected workspace.",
      );
    }
    input.signal?.throwIfAborted();
    return { sessionId };
  } catch (error) {
    if (sessionId !== null) {
      try {
        await call("thread/delete", { threadId: sessionId });
      } catch (cleanupError) {
        throw new Error(
          `Native export failed; Codex session ${sessionId} could not be removed.`,
          { cause: cleanupError },
        );
      }
    }
    throw error;
  } finally {
    closing = true;
    rejectPending(new Error("Codex export closed."));
    reader.close();
    child.stdin.end();
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          child.kill("SIGTERM");
          resolve();
        }, 2_000);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }
}

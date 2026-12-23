import os from "node:os";
import type {
  ExperimentalAiInferenceCompleteOutput,
  ExperimentalAiVoiceTranscribeOutput,
} from "@get-bb/plugin-sdk/ai-services";
import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import { experimental_probeAcpAgent } from "@get-bb/plugin-sdk/provider-bridge/acp";
import { acpHostContract } from "./contract.js";
import { resolveModifiedGrokLaunchCommand } from "./modified-grok-command.js";
import { resolveAcpNativeRoots } from "./native-roots/index.js";
import { GrokAuthController } from "./grok-auth-session.js";
import {
  completeGrokInference,
  toGrokAiServiceFailure,
} from "./grok-inference.js";

export { experimental_acpProviderBridge as experimental_providerBridge } from "@get-bb/plugin-sdk/provider-bridge/acp";

const grokAuth = new GrokAuthController();

export default experimental_defineHostEntry({
  contract: acpHostContract,
  handlers: {
    "ai.inference.complete": async (
      input,
    ): Promise<ExperimentalAiInferenceCompleteOutput> => {
      if (input.serviceId !== "grok") {
        return {
          ok: false,
          code: "request_failed",
          message: `This plugin serves no AI service "${input.serviceId}".`,
        };
      }
      try {
        return await completeGrokInference(input);
      } catch (error) {
        return toGrokAiServiceFailure(error);
      }
    },
    "ai.voice.transcribe": async (
      input,
    ): Promise<ExperimentalAiVoiceTranscribeOutput> => ({
      ok: false,
      code: "request_failed",
      message: `This plugin serves no AI service "${input.serviceId}" for voice transcription.`,
    }),
    probeAgent: async (input, context) =>
      experimental_probeAcpAgent({
        // The Host receives the packaged engine path in the probe request
        // environment. Resolve against that environment as well as the
        // plugin process environment so Dev, packaged Desktop, and remote
        // Hosts all probe the same Modified Grok binary.
        command: resolveModifiedGrokLaunchCommand(input.command, {
          ...process.env,
          ...input.env,
        }),
        args: input.args,
        env: input.env,
        cwd: context.experimental_paths.tempDir,
      }),
    resolveNativeRoots: (input) =>
      resolveAcpNativeRoots({
        agentId: input.providerId,
        cwd: input.cwd,
        homeDir: os.homedir(),
        env: process.env,
      }),
    "grokAuth.status": async (_input, context) => {
      grokAuth.bindLifecycle(context.lifecycle.signal);
      return grokAuth.status(context.experimental_paths.dataDir);
    },
    "grokAuth.start": async (input, context) => {
      grokAuth.bindLifecycle(context.lifecycle.signal);
      return grokAuth.start(
        context.experimental_paths.dataDir,
        input.requestSeq,
        context.experimental_retainWorker(),
      );
    },
    "grokAuth.submitCode": async (input, context) => {
      grokAuth.bindLifecycle(context.lifecycle.signal);
      return grokAuth.submitCode(input.code);
    },
    "grokAuth.cancel": async (_input, context) => {
      grokAuth.bindLifecycle(context.lifecycle.signal);
      return grokAuth.cancel();
    },
    "grokAuth.logout": async (_input, context) => {
      grokAuth.bindLifecycle(context.lifecycle.signal);
      return grokAuth.logout(context.experimental_paths.dataDir);
    },
  },
  dispose() {
    grokAuth.dispose();
  },
});

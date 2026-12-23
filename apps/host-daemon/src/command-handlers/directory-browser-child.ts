import { type HostDaemonOnlineRpcResult } from "@bb/host-daemon-contract";
import { z } from "zod";
import { getErrorCode } from "../command-dispatch-support.js";
import { browseHostDirectory } from "./host-files.js";

const directoryBrowserChildCommandSchema = z
  .object({
    type: z.literal("host.browse_directory"),
    path: z.string().min(1).optional(),
    rootPath: z.string().min(1).optional(),
  })
  .strict()
  .refine((command) => command.rootPath === undefined || command.path, {
    message: "path is required when rootPath is set",
  });

interface DirectoryBrowserChildSuccess {
  ok: true;
  result: HostDaemonOnlineRpcResult<"host.browse_directory">;
}

interface DirectoryBrowserChildFailure {
  ok: false;
  errorCode: string;
  errorMessage: string;
}

type DirectoryBrowserChildResponse =
  | DirectoryBrowserChildSuccess
  | DirectoryBrowserChildFailure;

function parseCommandArgument(): z.infer<
  typeof directoryBrowserChildCommandSchema
> {
  const encodedCommand = process.argv[2];
  if (!encodedCommand) {
    throw new Error("Directory browser child requires an encoded command");
  }
  return directoryBrowserChildCommandSchema.parse(
    JSON.parse(Buffer.from(encodedCommand, "base64url").toString("utf8")),
  );
}

async function run(): Promise<DirectoryBrowserChildResponse> {
  try {
    return {
      ok: true,
      result: await browseHostDirectory(parseCommandArgument()),
    };
  } catch (error) {
    return {
      ok: false,
      errorCode: getErrorCode(error),
      errorMessage: error instanceof Error ? error.message : String(error),
    };
  }
}

process.stdout.write(JSON.stringify(await run()));

export function handleDesktopStartupFailure(args: {
  argv: readonly string[];
  error: unknown;
  writeError(message: string): void;
  exitApplication(code: number): void;
  showError(message: string): Promise<void>;
}): void {
  const message =
    args.error instanceof Error
      ? (args.error.stack ?? args.error.message)
      : String(args.error);
  args.writeError(`${message}\n`);
  void args.showError(message);
}

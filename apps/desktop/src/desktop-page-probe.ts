export type DesktopPageProbe = { ok: true } | { ok: false; reason: string };

interface DesktopPageProbeArgs {
  url: string;
  timeoutMs: number;
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  maxAttempts?: 1 | 2 | 3;
  retryDelayMs?: number;
  onRetry?: (attempt: number, reason: string) => void;
}

type DesktopPageProbeAttempt = DesktopPageProbe & { retryable?: boolean };

export async function probeDesktopPage(
  args: DesktopPageProbeArgs,
): Promise<DesktopPageProbe> {
  const maxAttempts = args.maxAttempts ?? 1;
  for (let attempt = 1; ; attempt++) {
    const result = await probeDesktopPageOnce(args);
    if (result.ok) return { ok: true };
    if (!result.retryable || attempt >= maxAttempts) {
      return { ok: false, reason: result.reason };
    }
    args.onRetry?.(attempt, result.reason);
    await new Promise<void>((resolve) =>
      setTimeout(resolve, args.retryDelayMs ?? 250),
    );
  }
}

async function probeDesktopPageOnce(
  args: DesktopPageProbeArgs,
): Promise<DesktopPageProbeAttempt> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), args.timeoutMs);
  const request = args.fetchImpl ?? fetch;
  let pendingResource = "The application page";
  try {
    const page = await request(args.url, {
      signal: controller.signal,
      cache: "no-store",
    });
    if (!page.ok) {
      await page.body?.cancel();
      return {
        ok: false,
        reason: `The application page returned HTTP ${page.status}.`,
      };
    }
    if (
      !page.headers.get("content-type")?.toLowerCase().includes("text/html")
    ) {
      await page.body?.cancel();
      return {
        ok: false,
        reason: "The server returned data instead of an application page.",
      };
    }
    const html = await page.text();
    const scripts = [
      ...html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/giu),
    ];
    if (scripts.length === 0 || !/\bid\s*=\s*["']root["']/iu.test(html)) {
      return {
        ok: false,
        reason:
          "The server did not return the ThinkDeepWide application shell.",
      };
    }
    const stylesheets = [...html.matchAll(/<link\b[^>]*>/giu)]
      .filter(([tag]) => /\brel\s*=\s*["']stylesheet["']/iu.test(tag))
      .flatMap(([tag]) => {
        const href = tag.match(/\bhref\s*=\s*["']([^"']+)["']/iu)?.[1];
        return href ? [{ path: href, kind: "style" }] : [];
      });
    const resources = scripts
      .map((script) => ({ path: script[1]!, kind: "script" }))
      .concat(stylesheets);
    // Entry scripts and styles must be retrievable too: an old process can serve health or
    // cached HTML after its installation has been removed by another build.
    for (const entry of resources) {
      const resourceUrl = new URL(entry.path, page.url || args.url);
      if (resourceUrl.origin !== new URL(args.url).origin) continue;
      pendingResource = `Application entry ${resourceUrl.pathname}`;
      const resource = await request(resourceUrl.toString(), {
        signal: controller.signal,
        cache: "no-store",
      });
      const type = resource.headers.get("content-type")?.toLowerCase() ?? "";
      await resource.body?.cancel();
      if (
        !resource.ok ||
        (entry.kind === "style"
          ? !type.includes("text/css")
          : !type.includes("javascript") && !type.includes("ecmascript"))
      ) {
        return {
          ok: false,
          reason: `Application entry ${resourceUrl.pathname} is unavailable (HTTP ${resource.status}).`,
        };
      }
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      retryable: true,
      reason: controller.signal.aborted
        ? `${pendingResource} did not respond in time.`
        : error instanceof Error
          ? error.message
          : String(error),
    };
  } finally {
    clearTimeout(timer);
  }
}

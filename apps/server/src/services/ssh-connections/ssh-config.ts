const HOST_GLOB = /[?*]/;

export function parseSshConfigHostAliases(configText: string): string[] {
  const aliases: string[] = [];
  const seen = new Set<string>();
  for (const rawLine of configText.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/u, "").trim();
    if (line.length === 0) continue;
    const match = /^(host)\s+(.+)$/iu.exec(line);
    if (match === null) continue;
    const names = match[2].split(/\s+/u).filter((name) => name.length > 0);
    for (const name of names) {
      if (HOST_GLOB.test(name) || seen.has(name)) continue;
      seen.add(name);
      aliases.push(name);
    }
  }
  return aliases;
}

export function isSshConfigHostAlias(value: string): boolean {
  return value.trim().length > 0 && !HOST_GLOB.test(value.trim());
}

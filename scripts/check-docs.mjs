#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Check links we can prove locally. External URLs and fragments are not network
// checked; archive text describes old trees and is intentionally not normative.
export function markdownTargets(markdown) {
  const text = markdown.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[^\n]*$/gm, '')
    .replace(/`+[^`\n]*`+/g, '');
  const targets = [];
  for (const match of text.matchAll(/\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+["'][^\n]*?["'])?\s*\)/g)) {
    targets.push(match[1] ?? match[2]);
  }
  for (const match of text.matchAll(/^ {0,3}\[[^\]]+\]:\s*(?:<([^>]+)>|(\S+))/gm)) {
    targets.push(match[1] ?? match[2]);
  }
  return targets;
}

export function checkDocs(root, files) {
  const historical = (file) => /^(?:docs\/archive\/|recycle-bin\/)/.test(file);
  const markdown = [...new Set(files)].filter(file => /\.mdx?$/.test(file)
    && !historical(file) && !file.startsWith('apps/web/src/blog/') && existsSync(resolve(root, file)));
  const broken = [];
  const edges = new Map();
  for (const file of markdown) {
    const links = [];
    for (const raw of markdownTargets(readFileSync(resolve(root, file), 'utf8'))) {
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(raw)) continue;
      let target;
      try { target = decodeURIComponent(raw.split(/[?#]/)[0]); }
      catch { broken.push({ file, target: raw, reason: 'invalid URL encoding' }); continue; }
      if (!target) continue;
      const absolute = target.startsWith('/') ? resolve(root, `.${target}`) : resolve(root, dirname(file), target);
      const local = relative(root, absolute).split(sep).join('/');
      if (local === '..' || local.startsWith('../') || isAbsolute(local)) {
        broken.push({ file, target: raw, reason: 'outside repository' }); continue;
      }
      if (!existsSync(absolute)) { broken.push({ file, target: raw, reason: 'missing target' }); continue; }
      links.push(statSync(absolute).isDirectory() ? `${local}/README.md` : local);
    }
    edges.set(file, links);
  }
  const seen = new Set();
  const queue = ['README.md', 'AGENTS.md', 'docs/README.md'];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    queue.push(...(edges.get(file) ?? []));
  }
  const unlinked = markdown.filter(file => file.startsWith('docs/') && !seen.has(file));
  return { checkedFiles: markdown.length, broken, unlinked };
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const result = checkDocs(root, files);
  for (const item of result.broken) console.error(`${item.file}: ${item.reason}: ${item.target}`);
  for (const file of result.unlinked) console.error(`${file}: no route from README.md, AGENTS.md or docs/README.md`);
  if (result.broken.length || result.unlinked.length) process.exitCode = 1;
  else console.log(`Documentation links and entry points passed (${result.checkedFiles} files).`);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

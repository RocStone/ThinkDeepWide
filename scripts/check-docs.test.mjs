import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { checkDocs, markdownTargets } from './check-docs.mjs';

test('reads inline and reference links but ignores fenced and inline code', () => {
  assert.deepEqual(markdownTargets('[a](docs/a.md#title)\n[b]: <docs/b b.md>\n`[sample](absent)`\n```md\n[x](missing)\n```\n'), ['docs/a.md#title', 'docs/b b.md']);
});
test('checks repository targets and graph without requiring historical files to remain current', () => {
  const root = mkdtempSync(join(tmpdir(), 'bb-doc-links-'));
  const files = {
    'README.md': '[start](docs/README.md) [external](https://example.com) [root](/asset.svg)',
    'docs/README.md': '[guide](guide.md) [history](archive/old.md)',
    'docs/guide.md': '[bad](absent.md) [escape](../../outside.md)',
    'docs/orphan.md': 'orphan',
    'docs/archive/old.md': '[old](removed-source.md)',
    'asset.svg': '<svg/>',
  };
  try {
    for (const [file, content] of Object.entries(files)) { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), content); }
    const result = checkDocs(root, Object.keys(files));
    assert.deepEqual(result.unlinked, ['docs/orphan.md']);
    assert.deepEqual(result.broken.map(x => x.reason), ['missing target', 'outside repository']);
    writeFileSync(join(root, 'docs/guide.md'), '[orphan](orphan.md)');
    assert.deepEqual(checkDocs(root, Object.keys(files)).broken, []);
    assert.deepEqual(checkDocs(root, Object.keys(files)).unlinked, []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

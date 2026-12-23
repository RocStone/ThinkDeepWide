import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// Reuses the packaged conversation fixture, including its owned-data cleanup.
export async function metadataFooterUi({
  owner,
  page,
  click,
  key,
  eventually,
  api,
  list,
  tree,
  thread,
  evidence,
  checks,
}) {
  const node = tree.nodes[0];
  // AI jobs are disabled in this offline fixture. Seed their persisted output
  // so the production editor can be checked without making an AI request.
  const generated = "Verified the node summary and responsive composer footer";
  const db = new DatabaseSync(
    join(evidence, "../data/plugins/chat-tree/data.db"),
  );
  try {
    const updated = db
      .prepare(
        "UPDATE tree_nodes SET quick_summary = ?, final_summary = ?, summary_fallback = ?, updated_at = ? WHERE node_id = ?",
      )
      .run(
        "Check node summary",
        generated,
        "Offline first turn",
        Date.now(),
        node.nodeId,
      );
    assert.equal(updated.changes, 1);
  } finally {
    db.close();
  }
  assert.equal((await list()).nodes[0].finalSummary, generated);
  await owner.pageCommand("Page.reload", {});
  await eventually(
    () =>
      page(
        `!!document.querySelector('[data-tree-canvas-card="${node.nodeId}"]')`,
      ),
    "Seeded summary is loaded",
  );
  const dialog = '[role="dialog"][aria-label="Edit node details"]';
  const summary = `${dialog} textarea`;
  async function button(text) {
    const selector = await page(
      `(()=>{const b=[...document.querySelectorAll('button,[role=menuitem]')].find(e=>e.textContent.trim()===${JSON.stringify(text)});if(!b)return null;b.setAttribute('data-qa-button','target');return '[data-qa-button="target"]'})()`,
    );
    assert(selector, `Button ${text}`);
    await click(selector);
    await page(
      "document.querySelector('[data-qa-button]')?.removeAttribute('data-qa-button');true",
    );
  }
  async function edit() {
    const rect = await page(
      `document.querySelector('[data-tree-canvas-card="${node.nodeId}"] [role=treeitem]').getBoundingClientRect().toJSON()`,
    );
    for (const type of ["mousePressed", "mouseReleased"]) {
      await owner.pageCommand("Input.dispatchMouseEvent", {
        type,
        button: "right",
        clickCount: 1,
        x: rect.x + rect.width / 2,
        y: rect.y + rect.height / 2,
      });
    }
    await eventually(
      () =>
        page(
          "[...document.querySelectorAll('[role=menuitem]')].some(e=>e.textContent.trim()==='Edit')",
        ),
      "Node Edit action",
    );
    await button("Edit");
    await eventually(
      () => page(`!!document.querySelector(${JSON.stringify(summary)})`),
      "Metadata editor",
    );
  }
  async function fill(selector, value) {
    await click(selector);
    await page(
      `(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.focus();e.select();return e.selectionEnd-e.selectionStart})()`,
    );
    await owner.pageCommand("Input.insertText", { text: value });
  }
  async function value() {
    return page(`document.querySelector(${JSON.stringify(summary)})?.value`);
  }
  async function save() {
    await button("Save node details");
    await eventually(
      () => page(`!document.querySelector(${JSON.stringify(dialog)})`),
      "Metadata save closes editor",
    );
  }
  await edit();
  assert.equal(
    await value(),
    generated,
    "Editor initially displays generated summary",
  );
  await owner.snapshot("metadata-generated.png");
  await fill(summary, "Human summary regression");
  await save();
  assert.equal(
    (await list()).nodes[0].summaryOverride,
    "Human summary regression",
  );
  await owner.pageCommand("Page.reload", {});
  await eventually(
    () =>
      page(
        `!!document.querySelector('[data-tree-canvas-card="${node.nodeId}"]')`,
      ),
    "Node after refresh",
  );
  await edit();
  assert.equal(
    await value(),
    "Human summary regression",
    "Saved override survives refresh",
  );
  await button("Restore generated summary");
  assert.equal(
    await value(),
    generated,
    "Restore immediately displays generated text",
  );
  await owner.snapshot("metadata-restored.png");
  await save();
  assert.equal(
    (await list()).nodes[0].summaryOverride,
    null,
    "Restore clears only the override",
  );
  await edit();
  assert.equal(await value(), generated);
  await page(
    `(()=>{const label=[...document.querySelectorAll(${JSON.stringify(dialog + " label")})].find(e=>e.textContent.trim()==='Human note');if(!label?.control)throw Error('Human note control missing');label.control.setAttribute('data-qa-note','');return true})()`,
  );
  await fill("[data-qa-note]", "Note without a summary override");
  await save();
  const saved = (await list()).nodes[0];
  assert.equal(
    saved.summaryOverride,
    null,
    "Saving another field does not freeze generated text",
  );
  assert.equal(saved.conclusion, "Note without a summary override");
  checks.push(
    "metadata shows generated summary; edit/save/refresh/restore preserve summary ownership",
  );

  await click('[contenteditable="true"][role="textbox"]');
  await eventually(
    () => page("!!document.querySelector('[data-follow-up-composer-footer]')"),
    "Expanded composer footer",
  );
  await eventually(
    () =>
      page(
        "!!document.querySelector('[data-composer-footer-controls] [aria-label=\"Permission mode\"]')",
      ),
    "Permission control is available",
  );
  // Control the available footer width to reach even states below the native
  // window minimum. The real mounted production controls do all measurements.
  const footer = "[data-follow-up-composer-footer]";
  const inspect = () =>
    page(
      `(()=>{const f=document.querySelector('${footer}');const visible=s=>{const e=f.querySelector(s);return !!e&&e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0&&getComputedStyle(e).visibility!=='hidden'};const r=f.getBoundingClientRect();const row=f.querySelector('[data-composer-footer-row]').getBoundingClientRect();return {stage:Number(f.dataset.footerStage),width:r.width,height:r.height,margin:parseFloat(getComputedStyle(f).marginTop),rowWidth:row.width,machine:visible('[data-composer-footer-machine]'),project:visible('[data-composer-footer-project]'),controls:visible('[data-composer-footer-controls]'),percentages:visible('[data-cache-summary]')}})()`,
    );
  const originalStyle = await page(
    `document.querySelector('${footer}').getAttribute('style')`,
  );
  const samples = [];
  const stages = new Map();
  try {
    for (const width of Array.from({ length: 100 }, (_, i) => 1000 - i * 10)) {
      await page(
        `document.querySelector('${footer}').style.width='${width}px';true`,
      );
      await page(
        "new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))",
      );
      const sample = await inspect();
      assert(sample.height <= 24.5, "Footer never occupies two rows");
      if (sample.stage < 4)
        assert(
          sample.rowWidth <= sample.width - 29 + 0.5,
          "Visible row fits within padding",
        );
      assert.equal(sample.machine, sample.stage === 0);
      assert.equal(sample.project, sample.stage <= 1);
      assert.equal(sample.controls, sample.stage <= 2);
      assert.equal(sample.percentages, sample.stage <= 3);
      if (sample.stage === 4) {
        assert.equal(sample.height, 0);
        assert.equal(sample.margin, 0);
      }
      if (!stages.has(sample.stage)) {
        stages.set(sample.stage, width);
        await owner.snapshot(`footer-stage-${sample.stage}.png`);
      }
      samples.push(sample);
    }
    assert.deepEqual(
      [...stages.keys()],
      [0, 1, 2, 3, 4],
      "All five priority stages are reachable",
    );
    for (const [stage, width] of [...stages].reverse()) {
      await page(
        `document.querySelector('${footer}').style.width='${width}px';true`,
      );
      await eventually(
        async () => (await inspect()).stage === stage,
        `Footer restores stage ${stage}`,
      );
    }
    await writeFile(
      join(evidence, "metadata-footer.json"),
      JSON.stringify(
        { status: "passed", samples, summaryRestore: true },
        null,
        2,
      ) + "\n",
    );
    checks.push(
      "footer fits one row through all five priority stages and restores each stage on widening",
    );
  } finally {
    await page(
      `(()=>{const f=document.querySelector('${footer}');${originalStyle === null ? 'f.removeAttribute("style")' : `f.setAttribute('style',${JSON.stringify(originalStyle)})`};return true})()`,
    );
  }
}

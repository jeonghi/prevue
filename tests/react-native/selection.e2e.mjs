import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { compareFrames } from './compare-frame.mjs';
import { center, chromium, keep, projects, treeNodes } from './projects.mjs';

test('the inspector locates a design discrepancy and verifies the corrected frame', { timeout: 120000 }, async t => {
  const suite = await projects(1);
  t.after(() => suite.close());
  const [root] = suite.roots;
  const cli = (...args) => suite.cli(root, args);
  const sourceFile = path.join(root, 'OrderCard.tsx');
  const original = await readFile(sourceFile, 'utf8');
  function setTargetHeight(source) {
    const changed = source.replace('minHeight: 43, borderRadius: 9', 'minHeight: 56, borderRadius: 9');
    assert.notEqual(source, changed, 'Expected the 43 px detail button in the fixture');
    return changed;
  }
  // Keep an earlier real RN render as our local reference. The comparison also accepts design exports.
  await writeFile(sourceFile, setTargetHeight(original));
  const shown = await cli('show', 'OrderCard.preview.tsx', '--lang', 'ko');
  const reference = shown.cards[0];
  assert.equal(reference.imageGeneration, shown.generation);
  const buttonOf = async card => (await treeNodes(card)).find(n => n.testId === 'order-detail');
  const target = await buttonOf(reference);
  assert.deepEqual([reference.width, reference.height, target.bounds.width, target.bounds.height], [360, 320, 282, 56]);
  await keep(reference.imagePath, 'design-reference.png');

  async function save(file, contents, generation) {
    await writeFile(file, contents);
    const board = await cli('wait', file, '--after', String(generation));
    const card = board.cards[0];
    assert.equal(card.previewId, reference.previewId);
    assert.ok(board.generation > generation);
    assert.equal(card.status, 'ready');
    assert.equal(card.imageGeneration, board.generation);
    return card;
  }
  const before = await save(sourceFile, original, shown.generation);
  const button = await buttonOf(before);
  assert.deepEqual([button.bounds.width, button.bounds.height], [target.bounds.width, 43]);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const comparisonPage = await browser.newPage();
  const difference = await compareFrames(comparisonPage, reference.imagePath, before.imagePath);
  assert.equal(difference.match, false);
  assert.ok(difference.changedPixels > 0 && difference.changedBounds.height > 0);
  await keep(before.imagePath, 'design-mismatch.png');

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(shown.viewer);
  const locator = page.locator('.card[data-i="0"] .cstage img');
  await locator.waitFor({ state: 'visible' });
  await locator.evaluate(img => img.decode());
  const rect = await locator.boundingBox(), b = button.bounds;
  const selection = page.waitForResponse(r => new URL(r.url()).pathname === '/viewer/point' && r.request().method() === 'POST');
  await page.mouse.click(rect.x + rect.width * (b.x + b.width / 2) / before.width,
    rect.y + rect.height * (b.y + b.height / 2) / before.height);
  assert.ok((await selection).ok());
  const picked = await cli('selection');
  assert.equal(picked.node.testId, 'order-detail');
  assert.deepEqual(picked.node.bounds, button.bounds);
  assert.deepEqual(picked.node.source, button.source);
  if (process.env.PREVUE_DEMO_DIR) {
    await page.locator('.pc-float[data-placed] .rn-node-info').waitFor({ state: 'visible' });
    await page.screenshot({ path: path.join(process.env.PREVUE_DEMO_DIR, 'inspector.png') });
  }

  const { file, line, column } = picked.node.source;
  const selectedFile = path.join(root, file);
  const source = await readFile(selectedFile, 'utf8');
  assert.ok(source.split('\n')[line - 1].slice(column - 1).startsWith('<Pressable'));
  const corrected = await save(selectedFile, setTargetHeight(source), before.generation);
  const pointed = await cli('point', ...center(target), '--preview', reference.previewId);
  assert.equal(pointed.node.testId, 'order-detail');
  assert.deepEqual(pointed.node.bounds, target.bounds);
  const match = await compareFrames(comparisonPage, reference.imagePath, corrected.imagePath);
  assert.equal(match.match, true);
  assert.equal(match.changedPixels, 0);
  await keep(corrected.imagePath, 'design-corrected.png');

  const preview = path.join(root, 'OrderCard.preview.tsx');
  const definition = await readFile(preview, 'utf8');
  const doubleDensity = definition.replace('height: 320 }', 'height: 320, pixelRatio: 2 }');
  assert.notEqual(definition, doubleDensity);
  const scaled = await save(preview, doubleDensity, corrected.generation);
  const scaleMismatch = await compareFrames(comparisonPage, reference.imagePath, scaled.imagePath);
  assert.deepEqual(scaleMismatch, { reference: { width: 360, height: 320 }, capture: { width: 720, height: 640 },
    match: false, reason: 'dimensions' });
  if (process.env.PREVUE_DEMO_DIR) {
    const report = { referenceSource: 'earlier RN Web capture', target: target.bounds, selected: picked.node.bounds,
      source: picked.node.source, corrected: pointed.node.bounds, difference, match, scaleMismatch };
    await writeFile(path.join(process.env.PREVUE_DEMO_DIR, 'design-comparison.json'), JSON.stringify(report, null, 2) + '\n');
  }
});

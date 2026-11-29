import assert from 'node:assert/strict';
import { copyFile, cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';
import type { RenderResult, UINode, UITree } from '../src/protocol.ts';
import { ProjectSession } from '../src/session.ts';
import { createWebRenderer } from '../src/web/index.ts';

type Card = RenderResult & { name: string };
type Board = { ok: boolean; generation: number; cards: Card[] };
const routes = ['부산 → 서울', '대전 → 인천', '광주 → 수원'];

function flatten(nodes: UINode[]): UINode[] {
  return nodes.flatMap(node => [node, ...flatten(node.children)]);
}

function named(nodes: UINode[], property: 'testId' | 'text' | 'accessibilityRole', value: string) {
  const matches = nodes.filter(node => node[property] === value);
  assert.equal(matches.length, 1, 'Expected one ' + property + ' ' + value);
  return matches[0];
}

function card(board: Board, name: string): Card {
  const result = board.cards.find(item => item.name === name);
  assert.ok(result, name);
  return result;
}

async function frame(result: RenderResult, generation: number, label: string) {
  assert.equal(result.status, 'ready', JSON.stringify(result.error));
  assert.equal(result.generation, generation);
  assert.equal(result.imageGeneration, generation);
  assert.ok(result.treePath && result.imagePath);
  const tree: UITree = JSON.parse(await readFile(result.treePath, 'utf8'));
  const image = await readFile(result.imagePath);
  assert.deepEqual([result.width, result.height], [tree.width, tree.height]);
  assert.deepEqual([tree.width, tree.height], [image.readUInt32BE(16), image.readUInt32BE(20)]);
  // Retain named PNG/tree pairs when an evidence directory is requested.
  const dir = process.env.PREVUE_WEB_TEST_EVIDENCE;
  if (dir) {
    await mkdir(dir, { recursive: true });
    await copyFile(result.treePath, path.join(dir, label + '.json'));
    await copyFile(result.imagePath, path.join(dir, label + '.png'));
  }
  return { tree, nodes: flatten(tree.nodes), image, generation, sessionId: result.sessionId };
}

type Frame = Awaited<ReturnType<typeof frame>>;

// Decode the published PNGs in an empty page independently of the preview DOM.
async function comparePixels(decoder: Page, frames: Frame[], x: number, y: number) {
  return decoder.evaluate(async ({ images, x, y }) => {
    const colors: string[] = [];
    const differences: number[] = [];
    let previous: Uint32Array | undefined;
    for (const image of images) {
      const blob = await (await fetch('data:image/png;base64,' + image)).blob();
      const bitmap = await createImageBitmap(blob);
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      const offset = (Math.floor(y) * canvas.width + Math.floor(x)) * 4;
      colors.push('#' + Array.from(data.subarray(offset, offset + 3), c => c.toString(16).padStart(2, '0')).join(''));
      const current = new Uint32Array(data.buffer);
      if (previous) {
        let changed = 0;
        for (let i = 0; i < current.length; i++) if (current[i] !== previous[i]) changed++;
        differences.push(changed);
      }
      previous = current;
    }
    return { colors, differences };
  }, { images: frames.map(({ image }) => image.toString('base64')), x, y });
}

test('published RN Web fixture captures follow real saves and interactions', { timeout: 120000 }, async t => {
  const fixture = fileURLToPath(new URL('../../../fixtures/react-native-web', import.meta.url));
  const modules = path.resolve(process.env.PREVUE_TEST_FIXTURE ?? fixture, 'node_modules');
  const scratch = await realpath(await mkdtemp(path.join(tmpdir(), 'prevue-web-fixture-')));
  const root = path.join(scratch, 'app');
  await cp(fixture, root, { recursive: true, filter: file => path.basename(file) !== 'node_modules' });
  await symlink(modules, path.join(root, 'node_modules'), 'dir');
  const project = new ProjectSession(root, 'web', createWebRenderer());
  t.after(async () => { await project.dispose(); await rm(scratch, { recursive: true, force: true }); });
  await project.init(path.join(scratch, 'artifacts'));
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const decoder = await browser.newPage();

  async function show(file: string) {
    const board = await project.execute('show', { file }) as Board;
    assert.ok(board.ok, JSON.stringify(board));
    return board;
  }
  async function focus(board: Board, name: string) {
    const index = board.cards.indexOf(card(board, name));
    return frame(await project.execute('focus', { index }) as RenderResult, board.generation, name + '-initial');
  }
  async function tap(before: Frame, target: UINode, label: string) {
    const { x, y, width, height } = target.bounds;
    const result = await project.execute('touch', { x: x + width / 2, y: y + height / 2 }) as RenderResult;
    return frame(result, before.generation, label);
  }

  const order = await show('OrderCard.preview.tsx');
  await t.test('the loading state exposes progress and retry replaces the error state', async () => {
    const loading = await frame(card(order, 'Loading'), order.generation, 'Loading');
    assert.equal(named(loading.nodes, 'accessibilityRole', 'progressbar').accessibilityLabel, '운송 정보를 불러오는 중');
    const error = await focus(order, 'Error');
    named(error.nodes, 'text', '불러오기 실패');
    const ready = await tap(error, named(error.nodes, 'testId', 'order-retry'), 'Error-retried');
    named(ready.nodes, 'text', '운송 중');
    assert.ok(!ready.nodes.some(n => n.testId === 'order-retry' || n.text === '불러오기 실패'));
    assert.ok(!ready.image.equals(error.image));
  });

  const controls = await show('examples/Controls.preview.tsx');
  await t.test('the modal opens as a dialog and closing it restores the backdrop', async t => {
    const initial = await focus(controls, 'Modal');
    assert.ok(!initial.nodes.some(n => n.accessibilityRole === 'dialog'));
    const opened = await tap(initial, named(initial.nodes, 'testId', 'open-modal'), 'Modal-open');
    const contents = flatten(named(opened.nodes, 'accessibilityRole', 'dialog').children);
    const instructions = '도착 후 1층 물류 데스크에서 서명해 주세요.';
    named(contents, 'text', instructions);
    const closed = await tap(opened, named(contents, 'testId', 'close-modal'), 'Modal-closed');
    assert.ok(!closed.nodes.some(n => n.accessibilityRole === 'dialog' || n.testId === 'close-modal' || n.text === instructions));
    named(closed.nodes, 'testId', 'open-modal');
    const { colors } = await comparePixels(decoder, [initial, opened, closed], 1, 1);
    assert.notEqual(colors[1], colors[0]);
    assert.equal(colors[2], colors[0]);
    t.diagnostic('modal backdrop PNG (1, 1) ' + colors.join(' → '));
  });

  await t.test('choosing a shipment opens its detail screen and Back restores all three routes', async () => {
    const initial = await focus(controls, 'Navigation');
    named(initial.nodes, 'text', '운송 목록');
    for (const title of routes) named(initial.nodes, 'text', title);
    const detail = await tap(initial, named(initial.nodes, 'text', routes[1]), 'Navigation-detail');
    const shipment = '2.5톤 윙바디 · SD-2721';
    named(detail.nodes, 'text', shipment);
    named(detail.nodes, 'text', routes[1]);
    assert.ok(!detail.nodes.some(n => n.text === '운송 목록' || n.text === routes[0] || n.text === routes[2]));
    assert.ok(!detail.image.equals(initial.image));
    const list = await tap(detail, named(detail.nodes, 'testId', 'navigation-back'), 'Navigation-back');
    named(list.nodes, 'text', '운송 목록');
    for (const title of routes) named(list.nodes, 'text', title);
    assert.ok(!list.nodes.some(n => n.testId === 'navigation-back' || n.text === shipment));
    assert.ok(!list.image.equals(detail.image));
  });

  await t.test('dispatch, populated and empty lists, and the dark palette use the shipped fixture', async () => {
    const initial = await focus(controls, 'Button');
    const complete = await tap(initial, named(initial.nodes, 'testId', 'dispatch-button'), 'Button-dispatched');
    named(complete.nodes, 'text', '배차 요청 완료');
    assert.ok(!initial.image.equals(complete.image));
    const list = await frame(card(controls, 'List'), controls.generation, 'List');
    const empty = await frame(card(controls, 'Empty'), controls.generation, 'Empty');
    assert.deepEqual(list.nodes.filter(n => routes.includes(n.text ?? '')).map(n => n.text), routes);
    named(empty.nodes, 'text', '아직 예정된 운송이 없어요.');
    assert.ok(!empty.nodes.some(n => routes.includes(n.text ?? '')));
    assert.ok(!list.image.equals(empty.image));
    const dark = await frame(card(controls, 'Dark'), controls.generation, 'Dark');
    const { x, y, height } = named(dark.nodes, 'testId', 'order-card').bounds;
    assert.deepEqual((await comparePixels(decoder, [dark], x + 6, y + height / 2)).colors, ['#202f3b']);
  });

  await t.test('color-only saves and nested child addition/removal update the same pixel in committed generations', async t => {
    const board = await show('OrderCard.preview.tsx');
    const before = await focus(board, 'Default');
    const file = path.join(root, 'OrderCard.tsx');
    const source = await readFile(file, 'utf8');
    async function save(contents: string, previous: Frame, label: string) {
      await writeFile(file, contents);
      const next = await project.execute('wait', { file, after: previous.generation }) as Board;
      assert.ok(next.ok, JSON.stringify(next));
      assert.ok(next.generation > previous.generation);
      const value = await frame(card(next, 'Default'), next.generation, label);
      assert.equal(value.sessionId, previous.sessionId);
      return value;
    }

    const recolored = source.replace('backgroundColor: color.surface', "backgroundColor: '#39658d'");
    assert.notEqual(recolored, source);
    const color = await save(recolored, before, 'color-only');
    assert.deepEqual(color.tree, before.tree);

    const row = '<View style={styles.row}>';
    const nested = recolored.replace(row, `<View testID="delivery-notice" accessibilityLabel="도착 안내"
      style={{ position: 'absolute', top: 32, left: 4, width: 88, height: 24, backgroundColor: '#e6523d' }}>
      <Text testID="notice-copy" style={{ marginLeft: 14 }}>도착</Text>
    </View>\n        ` + row);
    assert.notEqual(nested, recolored);
    const added = await save(nested, color, 'child-added');
    const parent = named(added.nodes, 'testId', 'order-card');
    const notice = named(parent.children, 'testId', 'delivery-notice');
    assert.equal(notice.accessibilityLabel, '도착 안내');
    assert.equal(named(notice.children, 'testId', 'notice-copy').text, '도착');

    const removed = await save(recolored, added, 'child-removed');
    assert.ok(!removed.nodes.some(n => n.testId === 'delivery-notice' || n.testId === 'notice-copy'));
    assert.deepEqual(removed.tree, color.tree);
    assert.ok(removed.image.equals(color.image), 'Removing the child must reproduce the recolored PNG');

    const frames = [before, color, added, removed];
    const x = Math.floor(notice.bounds.x + 2), y = Math.floor(notice.bounds.y + notice.bounds.height / 2);
    const { colors, differences } = await comparePixels(decoder, frames, x, y);
    assert.deepEqual(colors, ['#ffffff', '#39658d', '#e6523d', '#39658d']);
    assert.ok(differences[0] > 0 && differences[1] > 0);
    assert.equal(differences[2], differences[1]);
    t.diagnostic('generations ' + frames.map(f => f.generation).join(' → ') + ', PNG (' + x + ', ' + y + ') ' +
      colors.join(' → ') + ', changed pixels ' + differences.join(' / '));
  });
});

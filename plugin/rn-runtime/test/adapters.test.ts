import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { discover } from '../src/registry.ts';
import { createWebRenderer } from '../src/web/index.ts';
import { createExpoRenderer } from '../src/expo/index.ts';
import { ProjectSession } from '../src/session.ts';
import type { RenderResult, UINode } from '../src/protocol.ts';

function flatten(nodes: UINode[]): UINode[] {
  return nodes.flatMap(node => [node, ...flatten(node.children)]);
}

async function scratch(t: TestContext, name: string) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'prevue-adapter-')));
  const fixture = fileURLToPath(new URL('../../../fixtures/' + name + '/', import.meta.url));
  t.after(() => rm(root, { recursive: true, force: true }));
  await cp(fixture, root, {
    recursive: true,
    filter: (f) => !['node_modules', '.expo', '.git'].includes(path.basename(f)),
  });
  await symlink(path.join(fixture, 'node_modules'), path.join(root, 'node_modules'), 'dir');
  const artifacts = await realpath(await mkdtemp(path.join(tmpdir(), 'prevue-adapter-images-')));
  t.after(() => rm(artifacts, { recursive: true, force: true }));
  return { root, artifacts };
}
test('CSF meta, args, custom render and explicit mocks; unsupported story features remain errors', async (t) => {
  const { root, artifacts } = await scratch(t, 'react-native-web');
  await mkdir(path.join(root, 'mocks'));
  await writeFile(path.join(root, 'mocks/device.ts'), "export default 'fixture-device'");
  await writeFile(
    path.join(root, 'prevue.web.json'),
    JSON.stringify({ mocks: { 'rn.device': './mocks/device.ts' } })
  );
  const file = 'Shipment.stories.tsx';
  await writeFile(
    path.join(root, file),
    `import React from 'react'; import {Text} from 'react-native'; import device from 'rn.device';
    function Label({city}){return <Text>{city} {device}</Text>}
    export default {title:'Shipment',component:Label,args:{city:'Seoul'}};
    export const Default = {};
    export const Other = {args:{city:'Busan'},render: args=><Text>Port {args.city}</Text>};
    export const Played = {play: async () => {}};`
  );
  const descriptors = (await discover(root)).filter((p) => p.source.file === file);
  assert.equal(descriptors.length, 3);
  const renderer = createWebRenderer();
  await renderer.prepare({ root, artifacts, platform: 'web', changed() {} });
  t.after(() => renderer.dispose());
  for (const [i, expected] of ['Seoul fixture-device', 'Port Busan'].entries()) {
    const result = await renderer.render({ preview: descriptors[i], generation: 1 });
    assert.equal(result.status, 'ready', result.error?.message);
    assert.ok((await readFile(result.treePath!, 'utf8')).includes(expected));
  }
  const denied = await renderer.render({ preview: descriptors[2], generation: 1 });
  assert.equal(denied.status, 'error');
  assert.equal(denied.error?.code, 'UNSUPPORTED_STORY');
});

test('CSF composes meta and story decorators around an interactive RN story with inherited parameters', async t => {
  const { root, artifacts } = await scratch(t, 'react-native-web');
  const file = 'Layered.stories.tsx';
  await writeFile(path.join(root, file), `
    import {useState} from 'react';
    import {View, Text, Pressable} from 'react-native';
    if (typeof document === 'undefined') throw Error('Discovery executed a CSF module.');
    const wrapper = id => (Story, ctx) => <View testID={id}><Story/></View>;
    function Desk(Story, ctx) {
      const [desk, selectDesk] = useState('A');
      return <View testID="meta-far">
        <Pressable testID="desk" onPress={() => selectDesk('B')}><Text>Change desk</Text></Pressable>
        {Story({args:{...ctx.args, city:'인천'}, desk, id:'ignored', parameters:{dispatch:{}}})}
      </View>;
    }
    function Receipt({args, ctx}) {
      const [count, setCount] = useState(0);
      const p = ctx.parameters.dispatch;
      return <Pressable testID="receipt" onPress={() => setCount(n => n + 1)}>
        <Text>{[ctx.title, ctx.id, ctx.name, ctx.componentId, ctx.viewMode, ctx.desk,
          ctx.initialArgs.city, args.city, args.route?.lost ?? 'shallow', p.region.city,
          p.region.gate, p.shift.join('/'), p.note, p.cancelled, count].join('|')}</Text>
      </Pressable>;
    }
    export default {title:'Ops/Dispatch', id:'dispatch', component:Receipt,
      args:{city:'서울', route:{lost:true}},
      parameters:{layout:'centered', dispatch:{region:{city:'서울',gate:'C'},shift:['AM','PM'],note:'retain',cancelled:'no'}},
      decorators:[wrapper('meta-near'), Desk],
      render: (args, ctx) => <Receipt args={args} ctx={ctx}/>
    };
    export const InTransit = {name:'운송 중',args:{city:'부산',route:{present:true}},
      decorators:[(Story, ctx) => <View testID="story-near"><Story args={{...ctx.args,city:ctx.args.city+'항'}}/></View>, wrapper('story-far')],
      parameters:{dispatch:{region:{city:'부산'},shift:['N'],note:undefined,cancelled:null}}};
    export const BadDecorator = {decorators:[42]};
    export const BadLayout = {parameters:{layout:'split'}};
    export const Addon = {parameters:{backgrounds:{default:'night'}}};
    export const Broken = {decorators:[()=>{throw Error('dispatch offline')}]};
    export const NeedsHooks = {render: (_, ctx)=>ctx.hooks.useArgs()};
    export const BadParameters = {parameters: []};
  `);
  const stories = (await discover(root)).filter(p => p.source.file === file);
  assert.deepEqual(stories.map(p => p.source.exportName),
    ['InTransit', 'BadDecorator', 'BadLayout', 'Addon', 'Broken', 'NeedsHooks', 'BadParameters']);
  const renderer = createWebRenderer();
  await renderer.prepare({root, artifacts, platform:'web', changed() {}});
  t.after(() => renderer.dispose());
  const session = await renderer.openSession({preview:stories[0], generation:1});
  t.after(() => session.close());
  function trail(nodes: UINode[], id: string, ancestors: string[] = []): string[] | undefined {
    for (const node of nodes) {
      const ids = node.testId ? [...ancestors, node.testId] : ancestors;
      if (node.testId === id) return ids;
      const found = trail(node.children, id, ids);
      if (found) return found;
    }
  }
  const first = await session.capture();
  assert.equal(first.status, 'ready', first.error?.message);
  const image = await readFile(first.imagePath!);
  assert.deepEqual([...image.subarray(0, 8)], [137,80,78,71,13,10,26,10]);
  const tree = await session.inspect();
  assert.deepEqual(trail(tree.nodes, 'receipt'), ['meta-far','meta-near','story-far','story-near','receipt']);
  const expected = 'Ops/Dispatch|dispatch--in-transit|운송 중|dispatch|story|A|부산|인천항|shallow|부산|C|N|retain||';
  assert.ok(JSON.stringify(tree).includes(expected + '0'), JSON.stringify(tree));
  async function tap(id: string) {
    const {bounds} = flatten((await session.inspect()).nodes).find(n => n.testId === id)!;
    await session.dispatch({type:'tap', x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2});
  }
  await tap('receipt');
  const tapped = await session.capture();
  assert.equal(tapped.status, 'ready', tapped.error?.message);
  assert.ok((await readFile(tapped.treePath!, 'utf8')).includes(expected + '1'));
  assert.notDeepEqual(await readFile(tapped.imagePath!), image);
  await tap('desk');
  assert.ok(JSON.stringify(await session.inspect()).includes(expected.replace('|A|', '|B|') + '1'));
  for (const [index, [code, message]] of [
    ['INVALID_STORY', 'decorator'], ['UNSUPPORTED_STORY', 'layout'], ['UNSUPPORTED_STORY', 'backgrounds'],
    ['WEB_RENDER_FAILED', 'dispatch offline'], ['UNSUPPORTED_STORY', 'hooks'], ['INVALID_STORY', 'parameters'],
  ].entries()) {
    const failed = await renderer.render({preview:stories[index + 1], generation:1});
    assert.equal(failed.error?.code, code, JSON.stringify(failed));
    assert.ok(failed.error?.message.toLowerCase().includes(message), failed.error?.message);
    assert.equal(failed.imagePath, undefined);
  }
});

test('CSF canvas layouts position a real RN view and sibling Story calls have independent args', async t => {
  const {root, artifacts} = await scratch(t, 'react-native-web');
  const file = 'Layout.stories.jsx';
  await writeFile(path.join(root, file), `
    import {View, Text} from 'react-native';
    function Box({label}) {
      return <View testID="box" style={{width:80,height:40}}><Text>{label}</Text></View>;
    }
    export default {component:Box};
    export const MainBox = {render: (args, ctx) => <Box label={ctx.title + '|' + ctx.id + '|' + ctx.name}/>};
    export const Centered = {parameters:{layout:'centered'}};
    export const Fullscreen = {parameters:{layout:'fullscreen'}};
    export const Unstyled = {parameters:{layout:'none'}};
    export const Siblings = {decorators: Story => <View>
      {Story({args:{label:'first branch'}})}<Story args={{label:'second branch'}}/>
    </View>};
  `);
  const previews = (await discover(root)).filter(p => p.source.file === file);
  const renderer = createWebRenderer();
  await renderer.prepare({root, artifacts, platform:'web', changed() {}});
  t.after(() => renderer.dispose());
  const positions = [[16,16], [80,60], [0,0], [0,0]];
  for (const [i, item] of previews.entries()) {
    const preview = {...item, viewport:{width:240, height:160}};
    const result = await renderer.render({preview, generation:1});
    assert.equal(result.status, 'ready', result.error?.message);
    const nodes = flatten(JSON.parse(await readFile(result.treePath!, 'utf8')).nodes);
    if (i < positions.length) {
      const {x, y, width, height} = nodes.find(node => node.testId === 'box')!.bounds;
      assert.deepEqual([x,y,width,height], [...positions[i],80,40], item.name);
    }
    const labels = nodes.map(node => node.text).filter(Boolean);
    if (item.name === 'MainBox') assert.deepEqual(labels, ['Layout|layout--main-box|Main Box']);
    if (item.name === 'Siblings') assert.deepEqual(labels, ['first branch', 'second branch']);
  }
  assert.equal(previews.length, 5);
});
test('project CSF annotations apply outside meta and story, stay isolated, and refresh after saving', async t => {
  const {root, artifacts} = await scratch(t, 'react-native-web');
  const config = path.join(root, '.storybook');
  await rm(path.join(config, 'preview.js'));
  const previewFile = path.join(config, 'preview.tsx');
  const mainFile = path.join(config, 'main.ts');
  await writeFile(mainFile, `const config = {stories:['../**/*.stories.tsx'], addons:[]}; export default config;`);
  const globalSource = (desk: string) => `
    import type {Preview} from '@storybook/react-native';
    import { Text, View } from 'react-native';
    if (typeof document === 'undefined') throw Error('Project preview executed in Node.');
    globalThis.__projectPreviewRuns = (globalThis.__projectPreviewRuns ?? 0) + 1;
    const desk = '${desk}';
    export const args = {station:'project', fleet:'trucks', city:'project'};
    export default {
      parameters:{layout:'fullscreen', freight:{desk,region:'project',zone:'east',codes:['P']},mixed:'scalar'},
      decorators:[(Story, ctx) => <View testID="project-decorator"><Text>{'dispatch ' + ctx.parameters.freight.desk}</Text><Story/></View>],
    };
  `;
  await writeFile(previewFile, globalSource('AM'));
  const file = 'Warehouse.stories.jsx';
  await writeFile(path.join(root, file), `
    import {Text, View} from 'react-native';
    if (!globalThis.__projectPreviewRuns) throw Error('Project annotations must run before the CSF module.');
    const layer = id => Story => <View testID={id}>{Story()}</View>;
    export default {title:'Warehouse', args:{station:'meta',city:'meta'}, decorators:[layer('meta')],
      parameters:{freight:{region:'meta',codes:['M']}, mixed:{old:'omit'}},
      render:(args,ctx)=><Text testID="record">{[args.fleet,args.station,args.city,ctx.parameters.freight.zone,
        ctx.parameters.freight.region,ctx.parameters.freight.codes,ctx.parameters.mixed.old ?? 'gone',
        ctx.parameters.mixed.now].join('/')}</Text>};
    export const Night = {args:{city:'story'},decorators:[layer('story')],parameters:{freight:{codes:['S']},mixed:{now:'new'}}};
  `);
  const plain = 'Plain.preview.jsx';
  await writeFile(path.join(root, plain), `
    import {Text} from 'react-native'; import {definePreview} from '@prevue/react-native';
    export const Default = definePreview({render:()=> <Text>{globalThis.__projectPreviewRuns ? 'project executed' : 'isolated'}</Text>});
  `);
  const previews = await discover(root);
  const csf = previews.find(item => item.source.file === file)!;
  const normal = previews.find(item => item.source.file === plain)!;
  const renderer = createWebRenderer();
  const changed = new EventEmitter();
  await renderer.prepare({ root, artifacts, platform:'web', changed: file => { changed.emit(file); } });
  t.after(() => renderer.dispose());
  const isolated = await renderer.render({preview:normal, generation:1});
  assert.equal(isolated.status, 'ready', isolated.error?.message);
  assert.ok((await readFile(isolated.treePath!, 'utf8')).includes('isolated'));
  const live = await renderer.openSession({preview:csf, generation:1});
  t.after(() => live.close());
  const first = await live.capture();
  assert.equal(first.status, 'ready', first.error?.message);
  const tree = await live.inspect();
  assert.deepEqual(flatten(tree.nodes).flatMap(n => n.testId ?? []), ['project-decorator','meta','story','record']);
  const texts = flatten(tree.nodes).map(n => n.text).filter(Boolean);
  assert.deepEqual(texts, ['dispatch AM', 'trucks/meta/story/east/meta/S/gone/new']);
  async function edit(file: string, content: string) {
    const event = once(changed, file, {signal:AbortSignal.timeout(10000)});
    await writeFile(file, content);
    await event;
  }
  await edit(previewFile, globalSource('PM'));
  const refreshed = await live.update({preview:csf, generation:2});
  assert.equal(refreshed.status, 'ready', refreshed.error?.message);
  assert.ok((await readFile(refreshed.treePath!, 'utf8')).includes('dispatch PM'));
  assert.notDeepEqual(await readFile(first.imagePath!), await readFile(refreshed.imagePath!));
  await edit(previewFile, 'export default {initialGlobals:{theme:"dark"}}');
  const denied = await live.update({preview:csf, generation:3});
  assert.equal(denied.error?.code, 'UNSUPPORTED_STORY');
  assert.match(denied.error!.message, /initialGlobals/);
  const ordinary = await renderer.render({preview:normal, generation:3});
  assert.equal(ordinary.status, 'ready', ordinary.error?.message);
  await edit(previewFile, globalSource('Night'));
  const recovered = await live.update({preview:csf, generation:4});
  assert.equal(recovered.status, 'ready', recovered.error?.message);
  await edit(mainFile, 'export default {addons:["@storybook/addon-backgrounds"]}');
  const addon = await live.update({preview:csf, generation:5});
  assert.equal(addon.error?.code, 'UNSUPPORTED_STORY');
  assert.match(addon.error!.message, /addons/);
  await edit(mainFile, 'export default {addons:[]}');
  const ok = await live.update({preview:csf, generation:6});
  assert.equal(ok.status, 'ready', ok.error?.message);
  await edit(path.join(config, 'preview.js'), 'export const parameters = {}');
  const ambiguous = await live.update({preview:csf, generation:7});
  assert.equal(ambiguous.error?.code, 'UNSUPPORTED_STORY');
  assert.match(ambiguous.error!.message, /preview\.js.*preview\.tsx/);
});

test('the shipped CSF receipt uses React Native Storybook project annotations and rejects conflicting directories', async t => {
  const {root, artifacts} = await scratch(t, 'react-native-web');
  await rename(path.join(root, '.storybook'), path.join(root, '.rnstorybook'));
  const preview = (await discover(root)).find(item => item.source.exportName === 'NightDelivery')!;
  const renderer = createWebRenderer();
  const changed = new EventEmitter();
  await renderer.prepare({root, artifacts, platform:'web', changed: file => { changed.emit(file); }});
  t.after(() => renderer.dispose());
  const receipt = await renderer.render({preview, generation:1});
  assert.equal(receipt.status, 'ready', receipt.error?.message);
  const tree = await readFile(receipt.treePath!, 'utf8');
  for (const value of ['부산 배차실', 'SD-2714', '야간 운송', '3팔레트']) assert.ok(tree.includes(value), value);
  const folder = path.join(root, '.storybook');
  await mkdir(folder);
  const main = path.join(folder, 'main.ts');
  const event = once(changed, main, { signal: AbortSignal.timeout(10000) });
  await writeFile(main, 'export default {addons:[]}');
  await event;
  const conflict = await renderer.render({preview, generation:2});
  assert.equal(conflict.error?.code, 'UNSUPPORTED_STORY');
  assert.match(conflict.error!.message, /Ambiguous Storybook configuration/);
});

test(
  'Expo SDK 54 uses its own Metro config, a React commit and a fresh bundle after a save',
  { timeout: 90000 },
  async (t) => {
    const { root, artifacts } = await scratch(t, 'react-native-expo');
    const core = new ProjectSession(root, 'web', createExpoRenderer());
    await core.init(artifacts);
    t.after(() => core.dispose());
    const file = 'MetroCard.preview.tsx';
    const first = (await core.execute('show', { file })) as {
      ok: boolean;
      cards: RenderResult[];
      generation: number;
    };
    assert.ok(first.ok, JSON.stringify(first.cards[0].error));
    assert.ok((await readFile(first.cards[0].treePath!, 'utf8')).includes('Expo 배송 조회'));
    const source = await readFile(path.join(root, file), 'utf8');
    await writeFile(path.join(root, file), source.replace('Expo 배송 조회', 'Expo 저장 확인'));
    const saved = (await core.execute('wait', {
      file,
      after: first.generation,
      timeout: 45,
    })) as typeof first;
    assert.ok(saved.ok, JSON.stringify(saved.cards[0].error));
    assert.ok(saved.generation > first.generation);
    assert.ok((await readFile(saved.cards[0].treePath!, 'utf8')).includes('Expo 저장 확인'));
    assert.notDeepEqual(await readFile(saved.cards[0].imagePath!), await readFile(first.cards[0].imagePath!));
  }
);

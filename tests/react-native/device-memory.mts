import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { isAlive, loadInstance, location } from '../../plugin/rn-runtime/src/instance.ts';
import { parseConfig } from '../../plugin/rn-runtime/src/native/device.ts';
import { findProject } from '../../plugin/rn-runtime/src/registry.ts';
import { processMemory, treeRssKiB } from './metrics.mjs';

const args = process.argv.slice(2);
assert(args.length && args.length % 3 === 0, 'Supply one or more groups: ios|android <device> <running project>');
const exec = promisify(execFile);
const sessions = [];
for (let i = 0; i < args.length; i += 3) {
  const [platform, device, project] = args.slice(i, i + 3);
  assert(platform === 'ios' || platform === 'android');
  const root = await findProject(path.resolve(project));
  const loc = location(root, platform);
  const record = await loadInstance(loc.record);
  assert(record && record.device === device && await isAlive(record, loc.key), 'Open a preview on the specified device first.');
  const { appId } = parseConfig(JSON.parse(await readFile(path.join(root, 'prevue.native.json'), 'utf8')), platform);
  sessions.push({ platform, device, appId, pid: record.pid });
}
assert.equal(new Set(sessions.map(s => s.pid)).size, sessions.length, 'Each measurement needs a distinct session.');

const rows = processMemory();
const results = [];
for (const { platform, device, appId, pid } of sessions) {
  const daemonTreeRssKiB = treeRssKiB(rows, [pid]);
  assert(daemonTreeRssKiB > 0, 'The preview daemon exited before the memory snapshot.');
  if (platform === 'android') {
    const { stdout } = await exec('adb', ['-s', device, 'shell', 'dumpsys', 'meminfo', appId], { timeout: 15_000 });
    const summary = /TOTAL PSS:\s*(\d+)\s+TOTAL RSS:\s*(\d+)/.exec(stdout);
    assert(summary, 'Android did not report PSS and RSS for ' + appId);
    results.push({ platform, device, appId, daemonTreeRssKiB, appPssKiB: Number(summary[1]), appRssKiB: Number(summary[2]) });
  } else {
    const { stdout } = await exec('xcrun', ['simctl', 'spawn', device, 'launchctl', 'list'], { timeout: 15_000 });
    const application = stdout.split('\n').map(line => line.trim().split(/\s+/))
      .find(([, , label]) => label?.startsWith('UIKitApplication:' + appId + '['));
    const appProcess = rows.find(row => row.pid === Number(application?.[0]));
    assert(appProcess?.rssKiB, 'The simulator app must be running on the selected device.');
    results.push({ platform, device, appId, daemonTreeRssKiB, appRssKiB: appProcess.rssKiB });
  }
}
console.log(JSON.stringify({ sessions: results, totalDaemonTreeRssKiB: treeRssKiB(rows, sessions.map(s => s.pid)) }, null, 2));

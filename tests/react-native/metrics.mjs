import { execFileSync } from 'node:child_process';

export function percentiles(samples) {
  if (!samples.length) throw new Error('At least one measurement is required.');
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    p50: sorted[Math.ceil(sorted.length * 0.5) - 1],
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
  };
}

export function processMemory() {
  const output = execFileSync('ps', ['-axo', 'pid=,ppid=,rss='], { encoding: 'utf8' });
  return output.trim().split('\n').map(line => {
    const [pid, parent, rssKiB] = line.trim().split(/\s+/).map(Number);
    return { pid, parent, rssKiB };
  });
}

/** Sum the kernel RSS counters for the union of these process trees. */
export function treeRssKiB(rows, roots) {
  const included = new Set(roots);
  let size;
  do {
    size = included.size;
    for (const { pid, parent } of rows) if (included.has(parent)) included.add(pid);
  } while (included.size !== size);
  return rows.reduce((sum, row) => sum + (included.has(row.pid) ? row.rssKiB : 0), 0);
}

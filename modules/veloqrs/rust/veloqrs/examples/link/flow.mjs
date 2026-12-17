// Pair with Veloq, list recent activities, read one, export it and reconnect,
// by running the veloq command and reading its JSON. The first run prints a QR
// code to scan in Veloq, Linked devices. It asks for the read right only.
import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';

process.env.VELOQ_STATE ||= 'veloq-pairing.json';
if (!existsSync(process.env.VELOQ_STATE)) {
  execFileSync('veloq', ['pair', '--scope', 'read', '--json'], { stdio: 'inherit' });
}

function get(method, params) {
  const answer = execFileSync('veloq', ['get', method, JSON.stringify(params), '--json'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['inherit', 'pipe', 'inherit'],
  });
  return JSON.parse(answer);
}

function recent() {
  const { cards } = get('feed.page', { limit: 5 });
  for (const card of cards) {
    console.log(`${card.startDateLocal.slice(0, 10)}  ${card.sportType ?? '-'}  ${card.name}`);
  }
  return cards;
}

const newest = { id: recent()[0].id };

const { record } = get('activity.record', newest);
console.log(`Read ${record.name}: moving ${Math.floor(record.movingTime)} s`);

const exported = get('export.activityGpx', newest);
if (exported.outcome === 'ready') {
  const name = basename(exported.file.filename);
  writeFileSync(name, exported.file.content);
  console.log(`Exported ${name}`);
} else {
  console.log(`Not exported: ${exported.outcome}`);
}

console.log('Reconnected with no new pairing:');
recent();

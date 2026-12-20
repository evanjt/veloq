// Pulls a gallery capture run off an emulator or a listed test handset into a captioned contact
// sheet.
//
//   npm run gallery [-- --entries a,b] [--out dir] [--annotate] [--publish]
//
// It opens `veloq://dev-gallery?capture=1` in the development build, polls the run's manifest for
// `done`, copies the run folder out through `run-as` and writes `<out>/<run>/index.html`.
// Nothing leaves the machine unless `--publish` is given: it replaces the served latest folder
// (VELOQ_GALLERY_PUBLISH_TO) with the run and prints the address (VELOQ_GALLERY_PUBLISH_URL). A
// published run is not written under `--out`, and once it is served the device's copies of it,
// and of every earlier run, are removed.

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { resolveDevice } from './lib/galleryDevice';
import {
  inspectTarget,
  publishFlagRefusal,
  publishPlan,
  publishRun,
  runsToRemove,
  type PublishPlan,
} from './lib/galleryPublish';
import { gallerySheet, type GalleryManifest } from './lib/gallerySheet';

const POLL_MS = 5_000;
const TIMEOUT_MS = 30 * 60_000;

function argument(flag: string): string | undefined {
  const at = process.argv.indexOf(flag);
  return at >= 0 ? process.argv[at + 1] : undefined;
}

function adb(serial: string, args: string[], encoding: 'utf8' | 'buffer' = 'utf8') {
  return execFileSync('adb', ['-s', serial, ...args], {
    encoding: encoding === 'utf8' ? 'utf8' : null,
    maxBuffer: 256 * 1024 * 1024,
  });
}

function attachedSerials(): { serial: string }[] {
  return execFileSync('adb', ['devices'], { encoding: 'utf8' })
    .split('\n')
    .slice(1)
    .map((line) => line.trim().split(/\s+/))
    .filter(([, state]) => state === 'device')
    .map(([serial]) => ({ serial: serial as string }));
}

function listedHandsets(): string[] {
  const file = resolve(
    process.env.XDG_CONFIG_HOME ?? `${process.env.HOME ?? ''}/.config`,
    'veloq/test-handsets'
  );
  try {
    return readFileSync(file, 'utf8')
      .split('\n')
      .map((line) => line.replace(/#.*/, '').trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function appId(): string {
  const identity = process.env.APP_VARIANT ?? 'dev';
  return execFileSync('node', ['scripts/lib/app-identity.js', 'appId'], {
    encoding: 'utf8',
    env: { ...process.env, APP_VARIANT: identity },
  }).trim();
}

function runAs(serial: string, id: string, command: string): Buffer {
  return adb(serial, ['exec-out', 'run-as', id, 'sh', '-c', command], 'buffer') as Buffer;
}

function sleep(ms: number): void {
  spawnSync('sleep', [String(ms / 1000)]);
}

function main(): void {
  const choice = resolveDevice(
    attachedSerials(),
    {
      ANDROID_SERIAL: process.env.ANDROID_SERIAL,
      VELOQ_TEST_HANDSETS: process.env.VELOQ_TEST_HANDSETS,
    },
    listedHandsets()
  );
  if ('refusal' in choice) {
    console.error(`gallery: ${choice.refusal}`);
    process.exit(1);
  }
  const { serial } = choice;
  const id = appId();
  if (!adb(serial, ['shell', 'pm', 'path', id]).includes('package:')) {
    console.error(`gallery: ${id} is not installed; npm run install:android dev`);
    process.exit(1);
  }
  const entries = argument('--entries')?.split(',');
  const annotate = process.argv.includes('--annotate');
  const outArgument = argument('--out');
  const publish = process.argv.includes('--publish');
  const flagRefusal = publishFlagRefusal(publish, outArgument);
  if (flagRefusal) {
    console.error(`gallery: ${flagRefusal}`);
    process.exit(1);
  }
  const out = resolve(outArgument ?? 'gallery');
  // The served folder is read once, before the capture, and that reading decides the replacement.
  let plan: PublishPlan | null = null;
  if (publish) {
    try {
      plan = publishPlan(
        true,
        {
          VELOQ_GALLERY_PUBLISH_TO: process.env.VELOQ_GALLERY_PUBLISH_TO,
          VELOQ_GALLERY_PUBLISH_URL: process.env.VELOQ_GALLERY_PUBLISH_URL,
        },
        inspectTarget
      );
    } catch (error) {
      console.error(`gallery: could not read the served folder: ${(error as Error).message}`);
      process.exit(1);
    }
    if (plan && 'refusal' in plan) {
      console.error(`gallery: ${plan.refusal}`);
      process.exit(1);
    }
  }

  const before = new Set(
    runAs(serial, id, 'ls files/gallery 2>/dev/null || true').toString().split('\n')
  );
  adb(serial, [
    'shell',
    'am',
    'start',
    '-a',
    'android.intent.action.VIEW',
    '-d',
    `"veloq://dev-gallery?capture=1${annotate ? '&annotate=1' : ''}${entries ? `&entries=${entries.join(',')}` : ''}"`,
    id,
  ]);

  const started = Date.now();
  let manifest: GalleryManifest | undefined;
  let run = '';
  while (Date.now() - started < TIMEOUT_MS) {
    sleep(POLL_MS);
    const runs = runAs(serial, id, 'ls files/gallery 2>/dev/null || true')
      .toString()
      .split('\n')
      .filter((name) => name && !before.has(name));
    run = runs.sort().at(-1) ?? '';
    if (!run) continue;
    try {
      const text = runAs(serial, id, `cat files/gallery/${run}/manifest.json`).toString();
      manifest = JSON.parse(text) as GalleryManifest;
    } catch {
      continue;
    }
    if (manifest.done) break;
  }
  if (!manifest?.done) {
    console.error('gallery: the capture run did not finish');
    process.exit(1);
  }

  const finished = manifest;
  const writeRun = (dir: string): void => {
    for (const record of finished.records) {
      if (record.error) continue;
      for (const file of [record.file, record.annotatedFile]) {
        if (!file) continue;
        writeFileSync(resolve(dir, file), runAs(serial, id, `cat files/gallery/${run}/${file}`));
      }
    }
    writeFileSync(resolve(dir, 'index.html'), gallerySheet(finished, entries));
  };

  if (plan && 'target' in plan) {
    try {
      publishRun(plan.target, writeRun);
    } catch (error) {
      console.error(`gallery: could not publish the run: ${(error as Error).message}`);
      process.exit(1);
    }
    const remove = runsToRemove([...before], run).map((name) => `files/gallery/${name}`);
    if (remove.length > 0) runAs(serial, id, `rm -rf ${remove.join(' ')}`);
    console.log(`published ${plan.target.url}`);
    return;
  }

  const dir = resolve(out, run);
  mkdirSync(dir, { recursive: true });
  writeRun(dir);
  console.log(`wrote ${resolve(dir, 'index.html')}`);
}

/** Runs this script again under the device lock, unless the caller already holds it. */
function takeDeviceLock(): void {
  if (process.env.VELOQ_DEVICE_LOCK_HELD) return;
  const lock = resolve(__dirname, 'with-device-lock.sh');
  const relock = spawnSync(lock, ['npx', 'tsx', __filename, ...process.argv.slice(2)], {
    stdio: 'inherit',
  });
  if (relock.error) {
    console.error(`gallery: could not run ${lock}: ${relock.error.message}`);
    process.exit(1);
  }
  process.exit(relock.status ?? 1);
}

if (require.main === module) {
  takeDeviceLock();
  main();
}

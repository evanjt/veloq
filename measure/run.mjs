// Bundles relaySeatSilence.ts with the app's link controller, the engine
// module replaced by the one enum the controller reads, and runs it.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '.relaySeatSilence.cjs');

await build({
  entryPoints: [join(here, 'relaySeatSilence.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: out,
  tsconfig: join(here, '..', 'tsconfig.json'),
  external: ['ws'],
  plugins: [
    {
      name: 'engine-stub',
      setup(b) {
        b.onResolve({ filter: /^veloqrs$/ }, () => ({ path: 'veloqrs', namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
          contents:
            'export const DisconnectReason = { Background: 0, SwitchedOff: 1, Removed: 2, Disconnected: 3, Declined: 4 };',
          loader: 'js',
        }));
      },
    },
  ],
});

const run = spawnSync(process.execPath, [out, ...process.argv.slice(2)], {
  stdio: 'inherit',
  cwd: join(here, '..'),
});
rmSync(out, { force: true });
process.exit(run.status ?? 1);

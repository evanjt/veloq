// The demo phone's answers cut to what the three measured screens ask for, so the stand-in phone
// inside the page does not carry the whole demo library into the page's memory.
//
// Usage: npx tsx measure/desktop-window/answers.ts <out.json>
import { writeFileSync } from 'node:fs';

import { phoneScript } from '../../src/__tests__/__shared__/connectPhoneScripts';
import { SHOWN_ACTIVITY } from '../../src/__tests__/__shared__/connectDemoLibrary';

export async function cutScript() {
  const script = await phoneScript('demo');
  const byActivity = Object.fromEntries(
    Object.entries(script.byActivity ?? {})
      .filter(([method]) => method.startsWith('activity.'))
      .map(([method, rows]) => [
        method,
        rows[SHOWN_ACTIVITY] === undefined ? {} : { [SHOWN_ACTIVITY]: rows[SHOWN_ACTIVITY] },
      ])
  );
  const windowed = { ...script.windowed, compare: {} } as typeof script.windowed;
  return { ...script, byActivity, windowed, tilesByBase: undefined, anyTile: undefined };
}

async function main(): Promise<void> {
  const out = process.argv[2];
  if (!out) throw new Error('name the file to write');
  const script = await cutScript();
  writeFileSync(out, JSON.stringify({ shown: SHOWN_ACTIVITY, ...script }));
}
if (process.argv[1]?.endsWith('answers.ts')) void main();

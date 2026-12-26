/**
 * Scenario: a warning the athlete did not ask for is raised as a dialog, from
 * an effect or from a module that runs with no screen open.
 *
 * Expected behaviour: the guard fails on both, also when the effect reaches the
 * dialog through a local function or a ref, passes a dialog raised from a press
 * handler, and passes an effect in a file listed with its reason.
 */

import { join } from 'node:path';
import { removeTrees, runScript, writeTree } from '../__shared__/scriptFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-unprompted-dialogs.mjs');
const BASELINE = 'scripts/baselines/unprompted-dialog-baseline.json';
const BACKGROUND = 'src/features/settings/lib/heldImport.ts';

const DIALOG = "import { inform } from '@/shared/ui/dialog';\n";

const handler = `${DIALOG}export function Tap() {
  const onPress = () => inform({ title: 'a', message: 'b' });
  return onPress;
}
`;

const inEffect = `${DIALOG}import { useEffect } from 'react';
export function Screen() {
  useEffect(() => {
    inform({ title: "it's", message: 'b' });
  }, []);
}
`;

const throughFunction = `${DIALOG}import { useEffect } from 'react';
export function Screen() {
  const ask = () => {
    inform({ title: 'a', message: 'b' });
  };
  function warn() {
    ask();
  }
  useEffect(() => {
    warn();
  }, []);
}
`;

const throughRef = `${DIALOG}import { useEffect, useRef } from 'react';
function ask() {
  inform({ title: 'a', message: 'b' });
}
export function Screen() {
  const askRef = useRef(ask);
  useEffect(() => {
    askRef.current();
  }, []);
}
`;

const pressOnly = `${DIALOG}import { useEffect } from 'react';
export function Screen() {
  function ask() {
    inform({ title: 'a', message: 'b' });
  }
  useEffect(() => {
    return undefined;
  }, []);
  return ask;
}
`;

function run(files: Record<string, string>, baseline: Record<string, string> = {}) {
  const root = writeTree({ [BASELINE]: JSON.stringify(baseline), ...files });
  return runScript(SCRIPT, ['--root', root, '--baseline', join(root, BASELINE)]);
}

afterAll(removeTrees);

describe('lint-unprompted-dialogs', () => {
  it('passes a dialog raised from a press handler', () => {
    expect(run({ 'src/features/x/Tap.tsx': handler }).status).toBe(0);
  });

  it('fails a dialog raised from an effect', () => {
    const r = run({ 'src/features/x/Screen.tsx': inEffect });
    expect(r.status).toBe(1);
    expect(r.output).toContain('src/features/x/Screen.tsx');
  });

  it('fails an effect that reaches a dialog through a local function or a ref', () => {
    for (const text of [throughFunction, throughRef]) {
      const r = run({ 'src/features/x/Screen.tsx': text });
      expect(r.status).toBe(1);
      expect(r.output).toContain('src/features/x/Screen.tsx');
    }
  });

  it('passes a local function that raises a dialog when no effect calls it', () => {
    expect(run({ 'src/features/x/Screen.tsx': pressOnly }).status).toBe(0);
  });

  it('passes an effect dialog listed with a reason, and fails the listing once stale', () => {
    const listed = { 'src/features/x/Screen.tsx': 'the recorder the athlete opened' };
    expect(run({ 'src/features/x/Screen.tsx': inEffect }, listed).status).toBe(0);
    expect(run({ 'src/features/x/Screen.tsx': handler }, listed).output).toContain('stale');
  });

  it('fails a background module that imports the dialog module', () => {
    const r = run({ [BACKGROUND]: handler });
    expect(r.status).toBe(1);
    expect(r.output).toContain(BACKGROUND);
  });
});

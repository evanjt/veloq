/**
 * Scenario: a flow asserts an id a component builds from the id its parent passes it, from a
 * local `const id` template, from a card's `blockId`, or one the operating system draws, and the
 * guard called each missing.
 * Expected behaviour: those ids resolve, including through a component that hands its own id
 * on, and an id nothing builds is still refused.
 */
import { resolve } from 'node:path';

import { fileText, removeTrees, runScript, writeTree } from '../__shared__/scriptFixture';

const GUARD = resolve(__dirname, '../../../scripts/lint-maestro-ids.mjs');

afterAll(removeTrees);

const SOURCES = {
  'src/Notice.tsx':
    'export function Notice({ testID }) {\n  return <Button testID={`${testID}-allow`} />;\n}\n',
  'src/Scanner.tsx':
    'export function Scanner({ testID }) {\n  return <><Notice testID={testID} outcome="x" /><View testID={`${testID}-open`} /></>;\n}\n',
  'src/Screen.tsx': 'export const S = () => <Scanner onClose={() => {}} testID="scan-camera" />;\n',
  'src/Card.tsx':
    'export function Card({ blockId }) {\n  return <View testID={blockId}><Text testID={`${blockId}-header`} /></View>;\n}\n',
  'src/TimeCard.tsx':
    'export function TimeCard({ blockId }) {\n  return <Card blockId={blockId} title="t" />;\n}\n',
  'src/PulseChart.tsx': 'export const P = () => <TimeCard blockId="pulse-bands" />;\n',
  'src/Row.tsx':
    'function Row({ entry }) {\n  const id = `job-run-${entry.id}`;\n  return <View testID={id} />;\n}\n',
};

function run(ids: string[]) {
  const flow = ids.map((id) => `- tapOn:\n    id: "${id}"\n`).join('');
  const root = writeTree({ ...SOURCES, '.maestro/flow.yaml': flow }, { prefix: 'maestro-ids-' });
  const baseline = writeTree({ 'baseline.json': '{"unresolved":[]}' }, { prefix: 'baseline-' });
  return runScript(GUARD, ['--root', root, '--baseline', `${baseline}/baseline.json`]);
}

describe('lint-maestro-ids', () => {
  it('resolves an id composed from a passed id, directly and through a hand-on', () => {
    const result = run(['scan-camera-open', 'scan-camera-allow']);
    expect(result.output).not.toContain('does not render');
    expect(result.status).toBe(0);
  });

  it('resolves a card id given as a blockId, through a component that hands it on', () => {
    const result = run(['pulse-bands', 'pulse-bands-header']);
    expect(result.output).not.toContain('does not render');
    expect(result.status).toBe(0);
  });

  it('resolves a regex id against a local const id template', () => {
    expect(run(['job-run-.*']).status).toBe(0);
  });

  it('leaves the operating system dialogs out', () => {
    expect(run(['com.android.permissioncontroller:id/allow']).status).toBe(0);
  });

  it('still refuses an id nothing builds', () => {
    const result = run(['scan-camera-missing']);
    expect(result.status).toBe(1);
    expect(result.output).toContain('scan-camera-missing');
  });
});

describe('lint-maestro-ids baseline', () => {
  function withBaseline(args: string[], env: Record<string, string> = {}) {
    const root = writeTree(
      { ...SOURCES, '.maestro/flow.yaml': '- tapOn:\n    id: "scan-camera-open"\n' },
      { prefix: 'maestro-ids-' }
    );
    const dir = writeTree(
      { 'baseline.json': '{"unresolved":["scan-camera-open","gone-id"]}' },
      { prefix: 'baseline-' }
    );
    const file = `${dir}/baseline.json`;
    const result = runScript(GUARD, ['--root', root, '--baseline', file, ...args], {
      env: { PATH: process.env.PATH, NODE_ENV: 'test', ...env },
    });
    return { result, file };
  }

  it('refuses a listed id the tree now renders in the commit hook and the daily run', () => {
    expect(withBaseline([]).result.status).toBe(1);
  });

  it('passes it in a landing, and --lower drops the listed ids that now resolve', () => {
    expect(withBaseline([], { VELOQ_LAND_BASE: 'abc' }).result.status).toBe(0);
    const { result, file } = withBaseline(['--lower']);
    expect(result.status).toBe(0);
    expect(JSON.parse(fileText(file))).toEqual({ unresolved: [] });
  });
});

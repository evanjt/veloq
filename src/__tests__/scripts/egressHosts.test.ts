// Scenario: the release build is run in stages with a packet capture, and the names it asked for
// are compared with a list per stage.
// Expected behaviour: an unlisted name fails and is named, a listed name passes, and a lookup in a
// stage that lists nothing fails.
import { execFileSync } from 'child_process';
import * as path from 'path';

const MODULE = path.resolve(__dirname, '../../../scripts/lib/egress.mjs');

function run<T>(call: string, ...args: unknown[]): T {
  const program = `import * as m from ${JSON.stringify(MODULE)};
console.log(JSON.stringify(m.${call}(...${JSON.stringify(args)})));`;
  return JSON.parse(
    execFileSync('node', ['--input-type=module', '-e', program], { encoding: 'utf8' })
  );
}

const namesFromTcpdump = (text: string) => run<string[]>('namesFromTcpdump', text);
const compareEgress = (observed: object, allowed: object) =>
  run<{ stage: string; name: string }[]>('compareEgress', observed, allowed);

const capture = [
  '10:00:01.000 IP 192.0.2.15.5353 > 192.0.2.3.53: 1+ A? exp.host. (26)',
  '10:00:01.001 IP 192.0.2.15.5354 > 192.0.2.3.53: 2+ AAAA? Auth.Veloq.fit. (30)',
  '10:00:01.002 IP 192.0.2.3.53 > 192.0.2.15.5353: 1 1/0/0 A 1.2.3.4 (42)',
  '10:00:01.003 IP 192.0.2.15.5355 > 192.0.2.3.53: 3+ A? exp.host. (26)',
].join('\n');

describe('namesFromTcpdump', () => {
  it('lists each asked name once, lower-cased, without the trailing dot', () => {
    expect(namesFromTcpdump(capture)).toEqual(['auth.veloq.fit', 'exp.host']);
  });
});

describe('compareEgress', () => {
  const allowed = {
    shared: ['*.google.com'],
    stages: { first: [], demo: ['auth.veloq.fit'] },
  };

  it('passes names the stage and the shared list allow', () => {
    expect(
      compareEgress({ first: ['time.google.com'], demo: ['auth.veloq.fit'] }, allowed)
    ).toEqual([]);
  });

  it('names an unlisted host and the stage it appeared in', () => {
    expect(compareEgress({ first: ['exp.host'], demo: [] }, allowed)).toEqual([
      { stage: 'first', name: 'exp.host' },
    ]);
  });

  it('does not let one stage borrow the names of another', () => {
    expect(compareEgress({ first: ['auth.veloq.fit'] }, allowed)).toEqual([
      { stage: 'first', name: 'auth.veloq.fit' },
    ]);
  });

  it('does not match a suffix wildcard against its bare parent or a lookalike', () => {
    const found = compareEgress({ first: ['google.com', 'evilgoogle.com'] }, allowed);
    expect(found.map((f) => f.name)).toEqual(['google.com', 'evilgoogle.com']);
  });
});

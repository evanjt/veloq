const {
  advisoriesOf,
  judge,
  newFailing,
  parsePolicy,
  rendererManifest,
  rendererVersion,
} = require('../../../scripts/lib/npm-advisories');

const TODAY = '2026-12-22';

/** An `npm audit --json` report carrying one object advisory per entry, keyed by package. */
function report(
  entries: Array<{ pkg: string; id: string; severity: string; dependencyEdge?: boolean }>
) {
  const vulnerabilities: Record<string, unknown> = {};
  for (const e of entries) {
    const advisory = {
      source: 1000 + e.id.length,
      name: e.pkg,
      title: `Advisory ${e.id}`,
      url: `https://github.com/advisories/${e.id}`,
      severity: e.severity,
      range: '<1.0.0',
    };
    vulnerabilities[e.pkg] = {
      name: e.pkg,
      severity: e.severity,
      via: [advisory, ...(e.dependencyEdge ? ['other-pkg'] : [])],
      nodes: [`node_modules/${e.pkg}`],
      fixAvailable: true,
    };
  }
  return { auditReportVersion: 2, vulnerabilities, metadata: {} };
}

const NO_POLICY = parsePolicy({ tools: [], exceptions: [] });

describe('reading an npm audit report', () => {
  it('reads each advisory object and skips the dependency names beside it', () => {
    const found = advisoriesOf(
      report([
        { pkg: 'widget-kit', id: 'GHSA-aaaa-bbbb-cccc', severity: 'high', dependencyEdge: true },
      ])
    );

    expect(found).toEqual([
      expect.objectContaining({ pkg: 'widget-kit', id: 'GHSA-aaaa-bbbb-cccc', severity: 'high' }),
    ]);
  });

  it('refuses an answer that is an error or is not an audit report', () => {
    expect(() => advisoriesOf({ error: { code: 'ENOTFOUND', summary: 'offline' } })).toThrow(
      'not an npm audit report'
    );
    expect(() => advisoriesOf({ metadata: {} })).toThrow('not an npm audit report');
    expect(() => advisoriesOf(null)).toThrow('not an npm audit report');
  });
});

describe('judging an npm audit report', () => {
  it('fails a high advisory that no exception covers', () => {
    const result = judge(
      report([{ pkg: 'widget-kit', id: 'GHSA-aaaa-bbbb-cccc', severity: 'high' }]),
      NO_POLICY,
      TODAY
    );

    expect(result.failing).toEqual([
      expect.objectContaining({
        pkg: 'widget-kit',
        id: 'GHSA-aaaa-bbbb-cccc',
        why: 'no exception',
      }),
    ]);
  });

  it('fails a critical advisory, and passes a moderate one without listing it', () => {
    const result = judge(
      report([
        { pkg: 'widget-kit', id: 'GHSA-aaaa-bbbb-cccc', severity: 'critical' },
        { pkg: 'gadget', id: 'GHSA-dddd-eeee-ffff', severity: 'moderate' },
      ]),
      NO_POLICY,
      TODAY
    );

    expect(result.failing.map((f: { pkg: string }) => f.pkg)).toEqual(['widget-kit']);
    expect(result.observed).toEqual([]);
  });

  it('passes a high advisory an exception covers, and lists it as excepted', () => {
    const policy = parsePolicy({
      exceptions: [
        {
          package: 'widget-kit',
          id: 'GHSA-aaaa-bbbb-cccc',
          reason: 'the affected feature is switched off on every page',
          expires: '2027-01-31',
        },
      ],
    });

    const result = judge(
      report([{ pkg: 'widget-kit', id: 'GHSA-aaaa-bbbb-cccc', severity: 'high' }]),
      policy,
      TODAY
    );

    expect(result.failing).toEqual([]);
    expect(result.observed).toEqual([
      expect.objectContaining({ pkg: 'widget-kit', id: 'GHSA-aaaa-bbbb-cccc', why: 'excepted' }),
    ]);
  });

  it('fails an exception on its first day past its expiry, and still passes on the expiry day', () => {
    const policy = parsePolicy({
      exceptions: [
        {
          package: 'widget-kit',
          id: 'GHSA-aaaa-bbbb-cccc',
          reason: 'pending a fix',
          expires: TODAY,
        },
      ],
    });
    const advisory = report([{ pkg: 'widget-kit', id: 'GHSA-aaaa-bbbb-cccc', severity: 'high' }]);

    expect(judge(advisory, policy, TODAY).failing).toEqual([]);
    expect(judge(advisory, policy, '2026-12-23').failing).toEqual([
      expect.objectContaining({ why: 'exception expired on 2026-12-22' }),
    ]);
  });

  it('lists a tool-only package without failing, whatever its severity', () => {
    const policy = parsePolicy({
      tools: [{ package: 'build-helper', reason: 'reached only from the prebuild step' }],
    });

    const result = judge(
      report([{ pkg: 'build-helper', id: 'GHSA-aaaa-bbbb-cccc', severity: 'high' }]),
      policy,
      TODAY
    );

    expect(result.failing).toEqual([]);
    expect(result.observed).toEqual([
      expect.objectContaining({ pkg: 'build-helper', why: 'tool' }),
    ]);
  });

  it('excuses a tool scoped to one lockfile only in that lockfile', () => {
    const policy = parsePolicy({
      tools: [
        {
          package: 'shared-name',
          lockfile: 'tooling',
          reason: 'reached only from the test runner',
        },
      ],
    });
    const advisory = report([{ pkg: 'shared-name', id: 'GHSA-aaaa-bbbb-cccc', severity: 'high' }]);

    expect(judge(advisory, policy, TODAY, 'tooling').failing).toEqual([]);
    expect(judge(advisory, policy, TODAY, 'root').failing).toEqual([
      expect.objectContaining({ pkg: 'shared-name', why: 'no exception' }),
    ]);
  });

  it('refuses a policy whose exception has no reason or a malformed expiry', () => {
    expect(() =>
      parsePolicy({
        exceptions: [{ package: 'widget-kit', id: 'GHSA-aaaa-bbbb-cccc', expires: '2027-01-31' }],
      })
    ).toThrow('reason');
    expect(() =>
      parsePolicy({
        exceptions: [
          { package: 'widget-kit', id: 'GHSA-aaaa-bbbb-cccc', reason: 'x', expires: '31/01/2027' },
        ],
      })
    ).toThrow('expires');
  });
});

describe('a pull request judged against its base', () => {
  it('fails for a high advisory its base lockfile lacks', () => {
    const base = report([]);
    const head = report([{ pkg: 'widget-kit', id: 'GHSA-aaaa-bbbb-cccc', severity: 'high' }]);

    expect(newFailing(base, head, NO_POLICY, TODAY)).toEqual(['widget-kit GHSA-aaaa-bbbb-cccc']);
  });

  it('does not fail for an advisory the base already carries', () => {
    const advisory = { pkg: 'widget-kit', id: 'GHSA-aaaa-bbbb-cccc', severity: 'high' };

    expect(newFailing(report([advisory]), report([advisory]), NO_POLICY, TODAY)).toEqual([]);
  });
});

describe('the renderer pinned in the generated module', () => {
  it('reads the pinned version from the generated source', () => {
    expect(rendererVersion("export const MAPLIBRE_GL_VERSION = '1.2.3';\n")).toBe('1.2.3');
  });

  it('refuses a source with no pinned version', () => {
    expect(() => rendererVersion('export const SOMETHING_ELSE = 1;\n')).toThrow(
      'MAPLIBRE_GL_VERSION'
    );
  });

  it('builds a lockfile whose only package is the renderer at that version', () => {
    const { lock } = rendererManifest('1.2.3');

    expect(Object.keys(lock.packages).sort()).toEqual(['', 'node_modules/maplibre-gl']);
    expect(lock.packages['node_modules/maplibre-gl'].version).toBe('1.2.3');
  });
});

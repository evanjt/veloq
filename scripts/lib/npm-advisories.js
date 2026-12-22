// Judges `npm audit --json` reports for the lockfiles the app, Connect and the
// auth worker are built from, and the renderer the map pages load.
//
// A high or critical advisory fails unless it is a tool-only package, which is
// listed and not judged, or an exception with a reason and an expiry date. An
// exception past its date fails again, so a reasoned exception cannot outlive
// its reason. A pull request fails only for a failing advisory its base lockfile
// lacks, so one published overnight turns main red and leaves other changes be.

const FAILING_SEVERITIES = new Set(['high', 'critical']);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The advisories an `npm audit --json` report carries, one per object in a
 * package's `via` list. A string there names a dependency the advisory reaches
 * through, not an advisory, so it is skipped. An advisory is identified by its
 * GitHub advisory id when it has one, and by its numeric source otherwise.
 */
function advisoriesOf(report) {
  if (
    !report ||
    typeof report !== 'object' ||
    report.error ||
    !report.vulnerabilities ||
    typeof report.vulnerabilities !== 'object' ||
    Array.isArray(report.vulnerabilities)
  ) {
    throw new Error('not an npm audit report');
  }
  const found = [];
  for (const [pkg, vulnerability] of Object.entries(report.vulnerabilities)) {
    for (const via of vulnerability.via ?? []) {
      if (!via || typeof via !== 'object') continue;
      const ghsa = /\/(GHSA-[\w-]+)$/.exec(via.url ?? '');
      const id = ghsa ? ghsa[1] : via.source === undefined ? '' : String(via.source);
      if (id === '') throw new Error(`advisory on ${pkg} has neither a GHSA url nor a source`);
      found.push({
        pkg,
        id,
        severity: via.severity ?? vulnerability.severity ?? 'unknown',
        title: via.title ?? '',
        url: via.url ?? '',
      });
    }
  }
  return found;
}

/**
 * The policy file, checked. `tools` names packages reached only by build-time
 * tooling, each with a reason, and with a `lockfile` when the name means one
 * package in one lockfile and another elsewhere. `exceptions` excuses one
 * advisory on one package until its date, each with a reason.
 */
function parsePolicy(raw) {
  const tools = (raw.tools ?? []).map((entry) => {
    if (typeof entry.package !== 'string' || !entry.package) {
      throw new Error('a tool entry names no package');
    }
    if (typeof entry.reason !== 'string' || !entry.reason.trim()) {
      throw new Error(`tool ${entry.package} has no reason`);
    }
    if (entry.lockfile !== undefined && (typeof entry.lockfile !== 'string' || !entry.lockfile)) {
      throw new Error(`tool ${entry.package} names no lockfile`);
    }
    return { package: entry.package, lockfile: entry.lockfile, reason: entry.reason };
  });
  const exceptions = (raw.exceptions ?? []).map((entry) => {
    if (typeof entry.package !== 'string' || typeof entry.id !== 'string' || !entry.id) {
      throw new Error('an exception names no package or advisory');
    }
    if (typeof entry.reason !== 'string' || !entry.reason.trim()) {
      throw new Error(`exception ${entry.package} ${entry.id} has no reason`);
    }
    if (typeof entry.expires !== 'string' || !DATE.test(entry.expires)) {
      throw new Error(`exception ${entry.package} ${entry.id} expires must be YYYY-MM-DD`);
    }
    return { package: entry.package, id: entry.id, reason: entry.reason, expires: entry.expires };
  });
  return { tools, exceptions };
}

/**
 * Each high or critical advisory, sorted into failing, or observed when a tool
 * or an unexpired exception covers it. A moderate or lower advisory is neither.
 * `lockfile` names the report being judged, for the tools scoped to one. `today`
 * is a YYYY-MM-DD date, passed in so the judgement is a function of its inputs;
 * an exception expiring today is still in force.
 */
function judge(report, policy, today, lockfile) {
  const failing = [];
  const observed = [];
  for (const advisory of advisoriesOf(report)) {
    if (!FAILING_SEVERITIES.has(advisory.severity)) continue;
    const tool = policy.tools.find(
      (t) => t.package === advisory.pkg && (t.lockfile === undefined || t.lockfile === lockfile)
    );
    if (tool) {
      observed.push({ ...advisory, why: 'tool' });
      continue;
    }
    const exception = policy.exceptions.find(
      (e) => e.package === advisory.pkg && e.id === advisory.id
    );
    if (!exception) {
      failing.push({ ...advisory, why: 'no exception' });
    } else if (exception.expires < today) {
      failing.push({ ...advisory, why: `exception expired on ${exception.expires}` });
    } else {
      observed.push({ ...advisory, why: 'excepted' });
    }
  }
  return { failing, observed };
}

/**
 * The `package id` keys of the head report's failing advisories that the base
 * report does not carry at all, whatever its severity, sorted. A pull request
 * fails for these.
 */
function newFailing(baseReport, headReport, policy, today, lockfile) {
  const base = new Set(advisoriesOf(baseReport).map((a) => `${a.pkg} ${a.id}`));
  const failing = judge(headReport, policy, today, lockfile).failing.map((a) => `${a.pkg} ${a.id}`);
  return [...new Set(failing.filter((key) => !base.has(key)))].sort();
}

/** The renderer version the generated module pins, read from its source text. */
function rendererVersion(source) {
  const match = /export const MAPLIBRE_GL_VERSION = '([^']+)'/.exec(source);
  if (!match) throw new Error('the generated module pins no MAPLIBRE_GL_VERSION');
  return match[1];
}

/**
 * A package.json and a lockfile whose only dependency is the renderer at its
 * pinned version, so `npm audit` judges that version and nothing else.
 */
function rendererManifest(version) {
  const name = 'veloq-renderer-check';
  const packageJson = {
    name,
    version: '0.0.0',
    private: true,
    dependencies: { 'maplibre-gl': version },
  };
  const lock = {
    name,
    version: '0.0.0',
    lockfileVersion: 3,
    requires: true,
    packages: {
      '': { name, version: '0.0.0', dependencies: { 'maplibre-gl': version } },
      'node_modules/maplibre-gl': { version },
    },
  };
  return { packageJson, lock };
}

module.exports = {
  advisoriesOf,
  judge,
  newFailing,
  parsePolicy,
  rendererManifest,
  rendererVersion,
};

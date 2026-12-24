// Compares the host names a release build asked for with the names each stage may ask for.

/** The names a `tcpdump -nr` listing shows as asked of the resolver, lower-cased and sorted. */
export function namesFromTcpdump(text) {
  const names = new Set();
  for (const match of text.matchAll(/\b(?:A|AAAA|HTTPS|SVCB)\? ([^\s]+?)\.?(?=\s)/g)) {
    names.add(match[1].toLowerCase());
  }
  return [...names].sort();
}

function allows(pattern, name) {
  if (pattern.startsWith('*.')) return name.endsWith(pattern.slice(1));
  return pattern === name;
}

/**
 * `observed` maps a stage to the names seen in it. `allowed` is `{ shared, stages }`: `shared` is
 * the platform's own names, `stages` the names the app may ask for in each stage. Returns every
 * name no list allows, with its stage. A stage absent from `stages` allows nothing of its own.
 */
export function compareEgress(observed, allowed) {
  const found = [];
  for (const [stage, names] of Object.entries(observed)) {
    const patterns = [...(allowed.shared ?? []), ...(allowed.stages?.[stage] ?? [])];
    for (const name of names) {
      if (!patterns.some((p) => allows(p, name))) found.push({ stage, name });
    }
  }
  return found;
}

/**
 * The stages that must show at least one of their own names. `allowed.required` lists the stages
 * whose capture has to hold a lookup of a name in that stage's own list, so a capture that
 * recorded nothing, or a stage whose window missed its traffic, cannot pass as a clean one.
 * Returns the stage of each that did not, and `{ stage: '*' }` when the whole capture is empty.
 */
export function missingEgress(observed, allowed) {
  const missing = [];
  const total = Object.values(observed).reduce((n, names) => n + names.length, 0);
  if (total === 0) missing.push({ stage: '*', reason: 'the capture holds no lookup at all' });
  for (const stage of allowed.required ?? []) {
    const own = allowed.stages?.[stage] ?? [];
    const seen = (observed[stage] ?? []).some((name) => own.some((p) => allows(p, name)));
    if (!seen) missing.push({ stage, reason: `saw none of its own hosts (${own.join(', ')})` });
  }
  return missing;
}

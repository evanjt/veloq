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

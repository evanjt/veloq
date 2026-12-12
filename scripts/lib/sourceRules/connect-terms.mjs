import { named } from './shared.mjs';

// Connect uses one word per idea. A section's count is traversals and a route's is activities,
// an activity is never a ride, and a count never says passes, attempts or visits. The glossary
// is in `web/connect/AGENTS.md`. This reads the English strings of the `connectPage` namespace
// and refuses a retired term. Other locales follow the English wording.
//
// Allowed: a sport's own name (`families.ride`, the threshold sport names) and a verb use of
// "passes" in the relay copy.
const BUNDLE = 'src/i18n/locales/en-GB.json';
const RETIRED = /\b(rides?|passes|pass|attempts?|visits?|visited|delta)\b/i;
const ALLOWED_KEYS = new Set(['families.ride', 'fitness.recentRides', 'connection.howRelay']);
const ALLOWED_PREFIXES = ['settings.thresholds.sports.'];

function termFailures(node, prefix = '') {
  const found = [];
  for (const [key, value] of Object.entries(node)) {
    const path = prefix + key;
    if (value && typeof value === 'object') {
      found.push(...termFailures(value, `${path}.`));
      continue;
    }
    if (typeof value !== 'string') continue;
    if (ALLOWED_KEYS.has(path) || ALLOWED_PREFIXES.some((p) => path.startsWith(p))) continue;
    // A placeholder is a variable name, not words an athlete reads.
    const words = value.replace(/\{\{[^}]*\}\}/g, '');
    const hit = words.match(RETIRED);
    if (hit) found.push({ path, term: hit[0] });
  }
  return found;
}

export default {
  catches:
    'a retired Connect term (ride for an activity, passes, attempts or visits for a count) reappears in a connectPage string',
  pathspec: [BUNDLE],
  check(sources) {
    const missing = named(sources, [BUNDLE]);
    if (missing.length > 0) return missing;
    const bundle = JSON.parse(sources.get(BUNDLE));
    return termFailures(bundle.connectPage ?? {}).map(
      ({ path, term }) => `connectPage.${path} says "${term}", a retired Connect term.`
    );
  },
  fix: 'use the glossary word in web/connect/AGENTS.md',
};

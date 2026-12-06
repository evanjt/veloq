// Which exports of the shared UI barrel have no gallery entry and no exemption.
//
// An export is covered when the gallery registry holds an entry whose id is the export's name in
// kebab-case (`StatTile` is `stat-tile`). Lower-case exports (hooks, helpers) and types are never
// components, so only PascalCase value exports are judged.

/** PascalCase to kebab-case: `CardHeader` is `card-header`, `ChartCard` is `chart-card`. */
export function kebab(name) {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .toLowerCase();
}

/** The value exports of the barrel whose names start with a capital letter and are not all caps. */
export function barrelComponents(indexSource) {
  const names = new Set();
  const stripped = indexSource.replace(/\/\/.*$/gm, '');
  const statements = stripped.match(/export\s+(type\s+)?\{[^}]*\}\s*from\s*'[^']+'/g) ?? [];
  for (const statement of statements) {
    if (/^export\s+type\s/.test(statement)) continue;
    const body = statement.slice(statement.indexOf('{') + 1, statement.indexOf('}'));
    for (const part of body.split(',')) {
      const item = part.trim();
      if (!item || /^type\s/.test(item)) continue;
      const name = item
        .split(/\s+as\s+/)
        .pop()
        .trim();
      if (/^[A-Z]/.test(name) && /[a-z]/.test(name)) names.add(name);
    }
  }
  return [...names].sort();
}

export function registryIds(registrySource) {
  return new Set([...registrySource.matchAll(/\bid:\s*'([a-z0-9-]+)'/g)].map((m) => m[1]));
}

/**
 * @param {string} indexSource   `src/shared/ui/index.ts`
 * @param {string} registrySource `src/shared/gallery/registry.tsx`
 * @param {Record<string, string>} exemptions export name to the reason it has no entry
 * @returns {string[]} one message per problem
 */
export function coverageProblems(indexSource, registrySource, exemptions) {
  const components = barrelComponents(indexSource);
  const ids = registryIds(registrySource);
  const problems = [];
  for (const name of components) {
    const covered = ids.has(kebab(name));
    const reason = exemptions[name];
    if (!covered && !reason) {
      problems.push(
        `${name} is exported from the shared UI with no gallery entry '${kebab(name)}'`
      );
    }
    if (covered && reason) {
      problems.push(`${name} has a gallery entry, so it leaves the exemption list`);
    }
  }
  for (const name of Object.keys(exemptions)) {
    if (!components.includes(name)) {
      problems.push(`${name} is on the exemption list but is not a component the barrel exports`);
    }
  }
  return problems;
}

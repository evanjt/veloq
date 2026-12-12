import { posix } from 'node:path';

// `src/shared/` is the layer every feature imports, so a cycle inside it is a
// module-initialisation order bug waiting for the one import that trips it.
export default {
  catches:
    'a cycle between modules under src/shared, whose initialisation order breaks on the one import that trips it',
  pathspec: ['src/shared'],
  check(sources) {
    const files = [...sources.keys()].filter((f) => /\.tsx?$/.test(f));
    const known = new Set(files);
    const edges = new Map();
    for (const file of files) {
      const targets = [];
      for (const match of sources.get(file).matchAll(/from\s+['"](\.[^'"]+)['"]/g)) {
        const base = posix.normalize(posix.join(posix.dirname(file), match[1]));
        const hit = [
          base,
          `${base}.ts`,
          `${base}.tsx`,
          `${base}/index.ts`,
          `${base}/index.tsx`,
        ].find((c) => known.has(c));
        if (hit) targets.push(hit);
      }
      edges.set(file, targets);
    }
    const cycles = [];
    const done = new Set();
    const onPath = [];
    const visit = (file) => {
      const at = onPath.indexOf(file);
      if (at !== -1) {
        cycles.push([...onPath.slice(at), file].join(' -> '));
        return;
      }
      if (done.has(file)) return;
      done.add(file);
      onPath.push(file);
      for (const target of edges.get(file)) visit(target);
      onPath.pop();
    };
    for (const file of files) visit(file);
    return cycles;
  },
  fix: 'move what both modules need into a third module that imports neither',
};

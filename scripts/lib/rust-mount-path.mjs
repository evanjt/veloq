// The module path a Rust file under the engine's src is mounted at, read from the
// `#[path = "..."] mod NAME;` line that mounts it. Usage: node rust-mount-path.mjs SRC_DIR FILE
// (FILE relative to SRC_DIR). Prints `parent::NAME` and exits 0, or prints nothing and exits 1
// when no path attribute mounts the file.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const [srcDir, file] = process.argv.slice(2);
const target = path.normalize(file);

function* rustFiles(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* rustFiles(p);
    else if (e.name.endsWith('.rs')) yield p;
  }
}

function parentModule(rel) {
  const parts = rel.replace(/\.rs$/, '').split(path.sep);
  if (parts.length === 1 && (parts[0] === 'lib' || parts[0] === 'main')) return [];
  if (parts[parts.length - 1] === 'mod') parts.pop();
  return parts;
}

for (const abs of rustFiles(srcDir)) {
  const rel = path.relative(srcDir, abs);
  const lines = readFileSync(abs, 'utf8').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*#\[path\s*=\s*"([^"]+)"\s*\]/);
    if (!m) continue;
    if (path.normalize(path.join(path.dirname(rel), m[1])) !== target) continue;
    for (let j = i + 1; j < lines.length && j <= i + 4; j++) {
      const mod = lines[j].match(/^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z0-9_]+)\s*;/);
      if (mod) {
        console.log([...parentModule(rel), mod[1]].join('::'));
        process.exit(0);
      }
    }
  }
}
process.exit(1);

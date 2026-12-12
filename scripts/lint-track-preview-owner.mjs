#!/usr/bin/env node
// A route or section shape drawn outside a map is the shared thumbnail,
// `src/shared/ui/TrackPreview.tsx`: one casing, one line colour, one pair of end
// markers and one scale on both axes. A screen that imports `Polyline` from
// react-native-svg draws its own trace instead, with whatever stroke and
// proportions it chose. Map code and tests may import it.

import { join, relative } from 'node:path';
import ts from 'typescript';

import { treeView } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const root = guardRoot(import.meta.url);
const tree = treeView(root, ['src']);
const OWNER = 'src/shared/ui/TrackPreview.tsx';
const SVG = 'react-native-svg';
const failures = [];

function check(file, source) {
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  for (const statement of parsed.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    if (!ts.isStringLiteral(statement.moduleSpecifier)) continue;
    if (statement.moduleSpecifier.text !== SVG) continue;
    if (statement.importClause?.isTypeOnly) continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const element of bindings.elements) {
      const imported = (element.propertyName ?? element.name).text;
      if (imported !== 'Polyline' || element.isTypeOnly) continue;
      const line = parsed.getLineAndCharacterOfPosition(statement.getStart(parsed)).line + 1;
      failures.push(
        `${relative(root, file)}:${line}: draw a route or section shape with TrackPreview from ${OWNER}, not with a Polyline from ${SVG}`
      );
    }
  }
}

const files = tree.files(
  join(root, 'src'),
  (file) =>
    /\.tsx?$/.test(file) &&
    !/\.(d|test|spec)\.tsx?$/.test(file) &&
    !file.includes('/__tests__/') &&
    !file.includes('/__mocks__/') &&
    !file.includes('/maps/')
);
if (!files.some((file) => relative(root, file) === OWNER)) {
  console.error(`lint-track-preview-owner: ${OWNER} not found`);
  process.exit(1);
}
for (const file of files) {
  if (relative(root, file) === OWNER) continue;
  const source = tree.text(file);
  if (!source || !source.includes(SVG)) continue;
  check(file, source);
}
if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}

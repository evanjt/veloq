import { posix } from 'node:path';
import { named, objectLiteral, parseSource, propertyName, ts } from './shared.mjs';

/** Whether a TSX file renders `<ScreenScrollView>`, or a list spreading `screenListInsets`. */
function rendersInsetScroll(text) {
  const sf = parseSource('x.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let found = false;
  const visit = (node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(sf);
      if (tag === 'ScreenScrollView') found = true;
      if (tag === 'FlatList' || tag === 'SectionList' || tag === 'ScrollView') {
        found ||= node.attributes.properties.some(
          (a) =>
            ts.isJsxSpreadAttribute(a) &&
            ts.isIdentifier(a.expression) &&
            a.expression.text === 'screenListInsets'
        );
      }
    }
    if (!found) ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/**
 * The names a TSX file's JSX reads as a value: a tag name, or an identifier given as an attribute
 * (`Scroll={PlainScroll}`). A name in a comment, a string or an unused import is not read.
 */
function jsxReadNames(text) {
  const sf = parseSource('x.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const names = new Set();
  const visit = (node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      if (ts.isIdentifier(node.tagName)) names.add(node.tagName.text);
      for (const attr of node.attributes.properties) {
        const value = ts.isJsxAttribute(attr) ? attr.initializer : undefined;
        if (
          value &&
          ts.isJsxExpression(value) &&
          value.expression &&
          ts.isIdentifier(value.expression)
        ) {
          names.add(value.expression.text);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return names;
}

/**
 * The files that define the components a file's JSX reads from its imports, through any barrel.
 * A route that hands its card a scroll it imports renders that scroll, and the scroll's file is
 * where its ScreenScrollView is.
 */
function renderedImportFiles(sources, file) {
  const sf = parseSource(file, sources.get(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const reads = jsxReadNames(sources.get(file));
  const out = [];
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !st.importClause) continue;
    const { name, namedBindings } = st.importClause;
    const bindings = [];
    if (name) bindings.push([name.text, 'default']);
    if (namedBindings && ts.isNamedImports(namedBindings)) {
      for (const spec of namedBindings.elements) {
        bindings.push([spec.name.text, (spec.propertyName ?? spec.name).text]);
      }
    }
    const target = resolveModule(sources, file, st.moduleSpecifier.text);
    if (!target) continue;
    for (const [local, imported] of bindings) {
      if (reads.has(local)) out.push(definingFile(sources, target, imported));
    }
  }
  return out.filter(Boolean);
}

/** The tracked file a module specifier written in `from` names, or undefined. */
function resolveModule(sources, from, specifier) {
  const base = specifier.startsWith('@/')
    ? `src/${specifier.slice(2)}`
    : specifier.startsWith('.')
      ? posix.join(posix.dirname(from), specifier)
      : null;
  if (base === null) return undefined;
  return [base, `${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`].find((f) =>
    sources.has(f)
  );
}

/**
 * The file that defines what `file` exports under `name`, following `export { a as b } from`
 * through barrels. A file that does not re-export the name defines it.
 */
function definingFile(sources, file, name, depth = 0) {
  if (depth > 4) return undefined;
  const sf = parseSource(file, sources.get(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  for (const statement of sf.statements) {
    if (
      !ts.isExportDeclaration(statement) ||
      !statement.moduleSpecifier ||
      !statement.exportClause ||
      !ts.isNamedExports(statement.exportClause)
    ) {
      continue;
    }
    const spec = statement.exportClause.elements.find((e) => e.name.text === name);
    if (!spec) continue;
    const target = resolveModule(sources, file, statement.moduleSpecifier.text);
    return (
      target && definingFile(sources, target, (spec.propertyName ?? spec.name).text, depth + 1)
    );
  }
  return file;
}

/**
 * The file that renders the screen a route file exports by default. A route that renders its own
 * scroll view is its own file; one that is `export default Screen` of an import is the file that
 * import resolves to, through any barrel. Undefined when the chain cannot be followed.
 */
function screenFile(sources, routeFile) {
  const sf = parseSource(
    routeFile,
    sources.get(routeFile),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  const exported = sf.statements.find(
    (st) => ts.isExportAssignment(st) && !st.isExportEquals && ts.isIdentifier(st.expression)
  )?.expression.text;
  if (!exported) return undefined;
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !st.importClause) continue;
    const { name, namedBindings } = st.importClause;
    let imported;
    if (name?.text === exported) imported = 'default';
    else if (namedBindings && ts.isNamedImports(namedBindings)) {
      const spec = namedBindings.elements.find((e) => e.name.text === exported);
      if (spec) imported = (spec.propertyName ?? spec.name).text;
    }
    if (!imported) continue;
    const target = resolveModule(sources, routeFile, st.moduleSpecifier.text);
    return target && definingFile(sources, target, imported);
  }
  return undefined;
}

// A collapsing large title only works when the screen's scroll view lets the system inset its
// content. `ScreenScrollView` sets that on iOS and `screenListInsets` carries it onto a list or a
// scroll view of another kind, so a route or tab root that takes a large title renders one of them.
// The tags are read from the syntax tree, so a mention in a comment or a string does not count. A
// route that only re-exports a feature's screen is judged by the file that defines that screen,
// and a route that hands its card a scroll it imports is judged by the file that defines the scroll.
export default {
  catches:
    'a large-title route whose scroll view does not inset its content, which leaves the content under the title at rest on iOS',
  pathspec: ['src/app', 'src/features', 'src/shared/app/screenHeaders.ts'],
  check(sources) {
    const headersFile = 'src/shared/app/screenHeaders.ts';
    const out = named(sources, [headersFile]);
    const headers = objectLiteral(sources.get(headersFile) ?? '', 'SCREEN_HEADERS');
    if (!headers) {
      if (sources.has(headersFile)) {
        out.push(`${headersFile}  has no SCREEN_HEADERS object for this rule to read`);
      }
      return out;
    }
    const largeTitled = (table) =>
      (table?.properties ?? [])
        .filter((p) => ts.isPropertyAssignment(p) && ts.isObjectLiteralExpression(p.initializer))
        .filter((p) =>
          p.initializer.properties.some(
            (q) =>
              ts.isPropertyAssignment(q) &&
              propertyName(q) === 'largeTitle' &&
              q.initializer.kind === ts.SyntaxKind.TrueKeyword
          )
        )
        .map(propertyName)
        .filter(Boolean);
    // A tab root's screen sits in its tab's directory, under the stack that gives it the header.
    const tabs = objectLiteral(sources.get(headersFile) ?? '', 'TAB_HEADERS');
    const flagged = [...largeTitled(headers), ...largeTitled(tabs).map((tab) => `(tabs)/${tab}`)];
    for (const route of flagged) {
      const file = [`src/app/${route}.tsx`, `src/app/${route}/index.tsx`].find((f) =>
        sources.has(f)
      );
      if (!file) {
        out.push(`${headersFile}  sets largeTitle on ${route}, which has no screen file`);
        continue;
      }
      const screen = screenFile(sources, file);
      const direct = [
        file,
        screen,
        ...renderedImportFiles(sources, file),
        ...(screen && screen !== file ? renderedImportFiles(sources, screen) : []),
      ].filter(Boolean);
      // A screen drawn inside a shared wrapper (`SettingsScreen`) has its scroll one render deeper.
      const judged = [
        ...direct,
        ...direct.slice(1).flatMap((f) => renderedImportFiles(sources, f)),
      ];
      if (!judged.some((f) => f && rendersInsetScroll(sources.get(f)))) {
        out.push(
          `${file}  is a large-title route and renders neither ScreenScrollView nor a list or scroll view spreading screenListInsets`
        );
      }
    }
    return out;
  },
  fix: 'render ScreenScrollView from @/shared/ui, or spread screenListInsets onto the FlatList or ScrollView',
};

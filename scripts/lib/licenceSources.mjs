import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// The display name the licences screen gives a dependency whose name differs from its package.
export const displayNames = {
  react: 'React',
  'react-native': 'React Native',
  expo: 'Expo',
  '@shopify/react-native-skia': 'React Native Skia',
  'react-native-svg': 'React Native SVG',
  '@tanstack/react-query': 'TanStack Query',
  '@react-native-async-storage/async-storage': 'AsyncStorage',
  zustand: 'Zustand',
  zod: 'Zod',
  geo: 'geo / geo-types',
  'react-native-paper': 'React Native Paper',
  'react-native-gesture-handler': 'React Native Gesture Handler',
  'react-native-reanimated': 'React Native Reanimated',
  'react-native-screens': 'React Native Screens',
  'react-native-webview': 'React Native WebView',
  'react-native-safe-area-context': 'React Native Safe Area Context',
  'react-native-body-highlighter': 'React Native Body Highlighter',
  'react-native-worklets': 'React Native Worklets',
  uniffi: 'UniFFI',
};

// Entries whose package is not the lower-cased display name.
export const packageOverrides = {
  'MapLibre GL JS': { npm: 'maplibre-gl' },
  'ICU4X (icu_* crates)': { crate: 'icu_properties' },
  'geo / geo-types': { crate: 'geo' },
  UniFFI: { crate: 'uniffi' },
  Manrope: { file: 'assets/fonts/Manrope-OFL.txt' },
};

// The entries of the licences screen's data module, each with the string fields it states.
export function parseLicenceEntries(ts, source) {
  const ast = ts.createSourceFile(
    'licences.ts',
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
  const entries = new Map();
  function visit(node) {
    if (ts.isObjectLiteralExpression(node)) {
      const fields = Object.fromEntries(
        node.properties
          .filter(ts.isPropertyAssignment)
          .filter((p) => ts.isIdentifier(p.name) && ts.isStringLiteral(p.initializer))
          .map((p) => [p.name.text, p.initializer.text])
      );
      if (fields.name) entries.set(fields.name, fields);
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return entries;
}

const LICENCE_FILE = /^(licen[sc]e|copying|unlicen[sc]e|notice)/i;

export function licenceFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(
    (file) => LICENCE_FILE.test(file) && !/\.(js|ts|json)$/.test(file)
  );
}

// The installed version of a crate, from the lock file.
export function lockedVersion(lock, crate) {
  const match = lock.match(new RegExp(`name = "${crate}"\\nversion = "([^"]+)"`));
  return match?.[1];
}

// A line stating who holds the copyright: it names a year, a (c) or a ©, and starts with Copyright or ©, which the licence's own
// sentences about "the copyright holder" do not.
const isCopyrightLine = (line) =>
  /^(copyright|©)/i.test(line.trim()) && /\b(19|20)\d\d\b|\(c\)|©/i.test(line);

export function copyrightLines(text) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(isCopyrightLine)
    .slice(0, 6);
}

// The licence text without its copyright lines and with whitespace made uniform, so the same
// licence from two packages compares equal.
export function licenceBody(text) {
  return text
    .split('\n')
    .filter((line) => !isCopyrightLine(line))
    .join('\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// The file of a directory that states one licence, chosen by the family the id names.
export function pickLicenceFile(dir, id) {
  const files = licenceFiles(dir);
  const family = id.split(/\s+WITH\s+/)[0].toLowerCase();
  const withException = /\sWITH\s/.test(id);
  const key = (file) => file.toLowerCase();
  const candidates = files.filter((file) => {
    const name = key(file);
    if (family.startsWith('apache')) return name.includes('apache');
    if (family === 'mit') return name.includes('mit') && !name.includes('apache');
    if (family.startsWith('bsd')) return name.includes('bsd');
    return false;
  });
  const exact = candidates.filter((file) => /exception/i.test(file) === withException);
  const pool = exact.length ? exact : candidates;
  if (pool.length) return join(dir, pool[0]);
  const plain = files.filter((file) => /^(licen[sc]e|copying)(\.(md|txt))?$/i.test(file));
  return plain.length ? join(dir, plain[0]) : undefined;
}

export function readFile(path) {
  return readFileSync(path, 'utf8');
}

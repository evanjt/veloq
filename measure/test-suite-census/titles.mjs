#!/usr/bin/env node
// Print each Jest case title as `file<TAB>title`, in source order, so a merge can diff titles before and after.
//
//   node measure/test-suite-census/titles.mjs src/__tests__/components/section/sectionsList*.test.tsx
//   node measure/test-suite-census/titles.mjs src/__tests__/components > titles.tsv

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CASE = /\b(?:it|test|vaultIt|vaultTest)((?:\.[A-Za-z]+)*)\s*\(/g;
const TITLE = /^\s*\(?\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/;
const TEST_FILE = /\.test\.(?:ts|tsx|js|jsx|mjs|cjs)$/;

function testFiles(path) {
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    const child = join(path, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : testFiles(child);
    return TEST_FILE.test(entry.name) ? [child] : [];
  });
}

// An `.each` table is a call of its own before the title, so its parentheses are skipped whole.
function afterCall(source, open) {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '(') depth++;
    else if (source[i] === ')' && --depth === 0) return i + 1;
  }
  return source.length;
}

export function caseTitles(source) {
  const titles = [];
  for (const match of source.matchAll(CASE)) {
    const lineStart = source.lastIndexOf('\n', match.index) + 1;
    if (source.slice(lineStart, match.index).trimStart().startsWith('//')) continue;
    const open = match.index + match[0].length - 1;
    const rest = match[1].includes('.each') ? source.slice(afterCall(source, open)) : source.slice(open + 1);
    const title = TITLE.exec(rest);
    if (title) titles.push(title[2]);
  }
  return titles;
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.error('usage: node measure/test-suite-census/titles.mjs FILE_OR_DIR...');
    process.exit(2);
  }

  const missing = args.filter((path) => !existsSync(path));
  if (missing.length) {
    console.error(`no such file or directory: ${missing.join(', ')}`);
    process.exit(1);
  }

  for (const file of args.flatMap((path) => testFiles(resolve(path)))) {
    for (const title of caseTitles(readFileSync(file, 'utf8'))) {
      console.log(`${relative(process.cwd(), file)}\t${title}`);
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();

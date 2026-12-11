#!/usr/bin/env node
// Print the flow files one shard of a tagged suite runs.
//
// Usage: shard-flows.mjs <index>/<count> <include,tags> <exclude,tags> [dir]
//        shard-flows.mjs --tags [dir]
//
// A flow is selected when it carries any included tag and none of the excluded
// ones, the rule `maestro test --include-tags --exclude-tags` applies. The
// selected files are sorted by name and dealt round-robin, so the split is a
// function of the file names alone and every selected flow lands in exactly
// one shard of any count. `--tags` prints each flow's tags as JSON, read by the
// vault tests, so they never parse a header another way.

import { readdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The tags in a flow's header, the block before the first `---`. */
export function tagsOf(source) {
  const lines = source.split(/^---\s*$/m)[0].split('\n');
  const start = lines.findIndex((line) => /^tags:\s*$/.test(line));
  if (start === -1) return [];
  const tags = [];
  for (const line of lines.slice(start + 1)) {
    // A blank or comment line inside the block does not end the list.
    if (/^\s*(#.*)?$/.test(line)) continue;
    const item = line.match(/^\s*-\s*([\w-]+)\s*(?:#.*)?$/);
    if (!item) break;
    tags.push(item[1]);
  }
  return tags;
}

function flowNames(dir) {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.yaml') && name !== 'config.yaml')
    .sort();
}

export function tagsByFlow(dir) {
  return Object.fromEntries(
    flowNames(dir).map((name) => [name, tagsOf(readFileSync(join(dir, name), 'utf8'))])
  );
}

export function shardFlows({ dir, include, exclude, index, count }) {
  if (!Number.isInteger(index) || !Number.isInteger(count) || count < 1 || index < 1 || index > count) {
    throw new Error(`shard ${index}/${count} is outside 1..count`);
  }
  const selected = flowNames(dir).filter((name) => {
    const tags = tagsOf(readFileSync(join(dir, name), 'utf8'));
    return tags.some((t) => include.includes(t)) && !tags.some((t) => exclude.includes(t));
  });
  return selected.filter((_, i) => i % count === index - 1).map((name) => join(dir, name));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  try {
    if (args[0] === '--tags') {
      console.log(JSON.stringify(tagsByFlow(args[1] ?? '.maestro')));
    } else {
      const [spec, includeArg = '', excludeArg = '', dir = '.maestro'] = args;
      const [index, count] = (spec ?? '').split('/').map(Number);
      const list = (value) => value.split(',').filter(Boolean);
      for (const file of shardFlows({ dir, include: list(includeArg), exclude: list(excludeArg), index, count })) {
        console.log(file);
      }
    }
  } catch (error) {
    console.error(`${basename(process.argv[1])}: ${error.message}`);
    process.exit(2);
  }
}

#!/usr/bin/env node
// Usage: from the repository root, node measure/maestro-inventory/assertions.mjs > assertions.tsv
// Count what each tagged flow asserts outside its helpers: the assertions that
// can fail it (not optional), the optional ones, and its screenshots. A flow
// with no hard assertion past its navigation proves only that the screen opens.
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const yaml = require('js-yaml');
const dir = '.maestro';
const ASSERT = new Set(['assertVisible', 'assertNotVisible', 'extendedWaitUntil', 'assertTrue', 'assertWithAI', 'copyTextFrom', 'evalScript']);
const rows = [];
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.yaml') && f !== 'config.yaml').sort()) {
  const src = fs.readFileSync(`${dir}/${f}`, 'utf8');
  const [head, ...body] = src.split(/\n---\s*\n/);
  const tags = (yaml.load(head) ?? {}).tags ?? [];
  if (!tags.some((t) => /^tier[0-3]$/.test(t))) continue;
  let hard = 0, soft = 0, shots = 0, helperAsserts = 0;
  const visit = (cmds) => {
    for (const c of cmds ?? []) {
      if (typeof c !== 'object' || !c) continue;
      for (const [k, v] of Object.entries(c)) {
        if (k === 'takeScreenshot') shots++;
        if (ASSERT.has(k)) {
          if (v && v.optional) soft++;
          else hard++;
        }
        if (k === 'runFlow' && v?.commands) visit(v.commands);
        if (k === 'runFlow' && v?.env?.TARGET) helperAsserts++;
        if (k === 'repeat' || k === 'retry') visit(v?.commands);
      }
    }
  };
  visit(yaml.load(body.join('\n---\n')));
  rows.push({ flow: f.replace('.yaml', ''), tags: tags.join(','), hard, soft, shots, helperAsserts });
}
for (const r of rows) console.log([r.flow, r.tags, r.hard, r.soft, r.shots, r.helperAsserts].join('\t'));

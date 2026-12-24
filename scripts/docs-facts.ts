#!/usr/bin/env npx tsx
/**
 * Writes the docs' facts file from the tree, checks the docs against it, and lists the pages to
 * read again. The facts, the page format and the checks are in scripts/lib/docsFacts.ts.
 *
 * Usage:
 *   npx tsx scripts/docs-facts.ts            write site/src/facts.json, keeping the command help
 *   npx tsx scripts/docs-facts.ts --cli      the same, and the command help from veloq-cli, built
 *                                            with cargo
 *   npx tsx scripts/docs-facts.ts --check    exit 1 naming every fact out of date, every fact a
 *                                            page names that does not exist, every page with no
 *                                            claims listed, and every claim whose path or symbol
 *                                            is gone, every translation that lacks what its
 *                                            English page names, and run the API reference's
 *                                            own check, the other docs page generated from the
 *                                            tree
 *   npx tsx scripts/docs-facts.ts --changed  exit 1 listing the pages whose cited files changed
 *                                            after the page was last committed, and the
 *                                            translations whose English page changed since
 *
 * The command help is checked by veloq-cli's own test, which draws it with clap and compares it
 * with the file, so `--check` needs no Rust build.
 */

import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import {
  CLI_PREFIX,
  FACTS_FILE,
  changedCitations,
  checkDocs,
  readFacts,
  writeFacts,
  type Facts,
} from './lib/docsFacts';
import { behindTranslations, translationProblems } from './lib/docsTranslations';

const ROOT = join(__dirname, '..');
const CLI_ARGS = join(ROOT, 'modules/veloqrs/rust/veloq-cli/src/args.rs');

/** The help of the command and of each subcommand, by fact id, as veloq-cli draws it. */
function cliFacts(): Facts {
  const run = spawnSync('cargo', ['run', '-q', '-p', 'veloq-cli', '--example', 'docs_help'], {
    cwd: join(ROOT, 'modules/veloqrs/rust'),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  if (run.error) throw new Error(`could not start cargo: ${run.error.message}`);
  if (run.status !== 0) throw new Error(`cargo run of the docs_help example exited ${run.status}`);
  const pages = JSON.parse(run.stdout) as Record<string, string>;
  const from = CLI_ARGS.slice(ROOT.length + 1);
  return Object.fromEntries(
    Object.entries(pages).map(([id, value]) => {
      if (!id.startsWith(CLI_PREFIX)) throw new Error(`the help example named ${id}`);
      return [id, { value, from, symbol: 'Cli' }];
    })
  );
}

async function main(argv: string[]): Promise<number> {
  if (argv.includes('--check')) {
    const problems = [...(await checkDocs(ROOT)), ...translationProblems(ROOT)];
    for (const problem of problems) console.error(`docs-facts: ${problem}`);
    const reference = spawnSync(process.execPath, ['scripts/build-api-reference.mjs', '--check'], {
      cwd: ROOT,
      stdio: 'inherit',
    });
    if (reference.error) {
      console.error(
        `docs-facts: could not start the API reference check: ${reference.error.message}`
      );
      return 1;
    }
    return problems.length === 0 && reference.status === 0 ? 0 : 1;
  }
  if (argv.includes('--changed')) {
    const changed = changedCitations(ROOT);
    for (const { page, files } of changed) {
      console.log(`${page}: read it again, its cited ${files.join(', ')} changed since`);
    }
    const behind = behindTranslations(ROOT);
    for (const page of behind) {
      console.log(`${page}: behind, its English page has changed since it was translated`);
    }
    return changed.length === 0 && behind.length === 0 ? 0 : 1;
  }
  const { facts, problems } = await readFacts(ROOT);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`docs-facts: ${problem}`);
    return 1;
  }
  writeFacts(ROOT, facts, argv.includes('--cli') ? cliFacts() : undefined);
  console.log(`docs-facts: wrote ${FACTS_FILE}`);
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(`docs-facts: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
);

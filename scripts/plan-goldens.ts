#!/usr/bin/env npx tsx
/**
 * The two bitwise golden commands for this machine's corpora, one per line.
 *
 * Kept apart from the shell so the command text has one owner, `goldenCommands`.
 */

import { goldenCommands } from './lib/mergeTestTargets';

console.log(goldenCommands().join('\n'));

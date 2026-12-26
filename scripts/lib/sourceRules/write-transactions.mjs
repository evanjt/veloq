// A write that opens its own transaction with rusqlite's `unchecked_transaction`
// or a raw BEGIN fails when the connection is already inside one, and a batch
// that groups writes into one transaction is exactly that case. The write
// transaction in persistence/mod.rs (`begin_write_txn`, `in_write_txn`,
// `WriteTxn`) turns the inner one into a savepoint, so every write in
// persistence goes through it.
//
// So non-test code under persistence/ may not call `unchecked_transaction`,
// `transaction` or `transaction_with_behavior`, nor run a statement that
// begins, commits or rolls back, outside the files that own
// those: mod.rs holds the primitive, read_pool.rs and record_backup.rs hold
// read snapshots (`BEGIN DEFERRED`) that never write, and schema.rs holds the
// migration scripts that begin and commit their own batch at open, before any
// batch can be open around them.
//
// A named savepoint nests inside a transaction and is left alone.
//
// Test code is every file under a `tests/` directory, a `tests.rs` or `*_tests.rs` file a
// parent mounts under `#[cfg(test)]` by `#[path]`, and everything from a file's first
// `#[cfg(test)]` on.

const PERSISTENCE = 'modules/veloqrs/rust/veloqrs/src/persistence';

const OWNERS = new Set(['mod.rs', 'read_pool.rs', 'record_backup.rs', 'schema.rs']);

const CALL = /\.(?:unchecked_transaction|transaction|transaction_with_behavior)\s*\(/g;
// A SQL statement, not a calendar line: `BEGIN:VEVENT` and `END:VCALENDAR` carry a colon.
const STATEMENT = /"\s*(?:BEGIN|COMMIT|END|ROLLBACK(?!\s+TO\b))\b(?!:)/g;

// Comments blanked, offsets kept, so a comment naming a call is not one.
function withoutComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length));
}

function hits(rel, source) {
  const parts = rel.split('/');
  if (parts.includes('tests') || parts.includes('migrations')) return [];
  if (/(?:^|_)tests\.rs$/.test(parts.at(-1))) return [];
  if (OWNERS.has(parts.at(-1)) && parts.length === PERSISTENCE.split('/').length + 1) return [];
  const code = withoutComments(source);
  const test = code.search(/#\[cfg\(test\)\]/);
  const end = test === -1 ? code.length : test;
  const found = [];
  for (const re of [CALL, STATEMENT]) {
    re.lastIndex = 0;
    for (let m = re.exec(code); m && m.index < end; m = re.exec(code)) {
      found.push(`${rel}:${code.slice(0, m.index).split('\n').length}`);
    }
  }
  return found;
}

export default {
  catches:
    'a persistence write opening its own transaction with unchecked_transaction, transaction or a raw BEGIN, which fails with "cannot start a transaction within a transaction" when a batch already holds one open',
  pathspec: [PERSISTENCE],
  check(sources) {
    return [...sources]
      .filter(([file]) => file.endsWith('.rs'))
      .flatMap(([file, text]) => hits(file, text));
  },
  fix: 'use in_write_txn or WriteTxn from persistence/mod.rs',
};

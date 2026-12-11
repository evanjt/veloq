#!/bin/sh
# The cargo-audit lane of the job gate: the advisory check of the engine crate, run from
# modules/veloqrs/rust with the cargo-audit binary found where cargo finds it.
#
# cargo runs an external subcommand from its cargo home's `bin` directory as well as from PATH, so
# a binary installed there runs under cargo whatever PATH holds. The lane checks `command -v`, which
# reads PATH alone, so that directory is put on PATH first: a gate started with the distribution's
# cargo on PATH and no `~/.cargo/bin` in it refused before the audit could run.
#
# Usage: scripts/gate-cargo-audit.sh COMMAND...   (from the repository root)
set -eu

PATH="${CARGO_HOME:-$HOME/.cargo}/bin:$PATH"
export PATH

if ! command -v cargo-audit >/dev/null 2>&1; then
  echo 'gate: cargo-audit is not installed (cargo install cargo-audit), so the advisory check cannot run' >&2
  exit 1
fi
cd modules/veloqrs/rust
exec "$@"

#!/bin/sh
# The one check a job runs on its change: the typecheck, the Jest suites that reach the changed
# files, and for Rust a nextest run filtered to the test modules and test files the change touches,
# on the core set (no vault feature). It never runs the whole lib suite, the vault feature or the
# workspace. A Rust change no filter can be built for stops it with the reason, before cargo runs.
# The change is what differs from JOB_CHECK_BASE (default HEAD) plus untracked files. Each command
# is printed before it runs.
set -eu
cd "$(git rev-parse --show-toplevel)"

CRATE=modules/veloqrs/rust/veloqrs
base=${JOB_CHECK_BASE:-HEAD}

run() {
  printf '+'
  for a in "$@"; do printf ' %s' "$a"; done
  printf '\n'
  "$@"
}

changed=$( (git diff --name-only --diff-filter=d "$base"; git ls-files --others --exclude-standard) | sort -u)

run npm run typecheck

# Jest: the suites the import graph says reach a changed file (scripts/related-suites.mjs).
ts=$(printf '%s\n' "$changed" | grep -E '\.(ts|tsx|js|jsx|mjs|cjs)$|^(src|modules)/.*\.json$' || true)
if [ -n "$ts" ]; then
  projects='app dom'
  if printf '%s\n' "$ts" | grep -Eq '^(scripts/|config/|\.husky/|\.github/|\.maestro/)|^src/__tests__/scripts/'; then
    projects='app dom tooling'
  fi
  # shellcheck disable=SC2086
  suites=$(node scripts/related-suites.mjs --config config/jest.config.js --projects "$projects" $ts)
  if [ -n "$suites" ]; then
    # shellcheck disable=SC2086
    run npx jest --config config/jest.config.js --selectProjects $projects --passWithNoTests \
      --runTestsByPath $suites
  else
    echo "job-check: no Jest suite reaches the change"
  fi
fi

# Rust: every changed path under the engine crate becomes a nextest filter term.
rust=$(printf '%s\n' "$changed" | grep -E "^modules/.*(\.rs|\.toml|\.sql|\.lock)$|^modules/veloqrs/rust/" || true)
if [ -n "$rust" ]; then
  expr=
  unfiltered=
  for f in $rust; do
    term=
    case $f in
      "$CRATE"/src/lib.rs | "$CRATE"/src/main.rs) ;;
      "$CRATE"/src/*.rs)
        m=${f#"$CRATE"/src/}
        m=${m%.rs}
        m=${m%/mod}
        term="test(~$(printf '%s' "$m" | sed 's|/|::|g')::)"
        ;;
      "$CRATE"/tests/*.rs)
        t=${f#"$CRATE"/tests/}
        case $t in
          *_support/*)
            # A support module is no test binary: it runs inside every binary that declares it.
            sup=${t%%/*}
            for root in "$CRATE"/tests/*.rs "$CRATE"/tests/*/main.rs; do
              [ -f "$root" ] || continue
              grep -Eq "^[[:space:]]*(pub )?mod $sup;" "$root" || continue
              r=${root#"$CRATE"/tests/}
              case $r in */main.rs) r=${r%/main.rs} ;; *) r=${r%.rs} ;; esac
              term="${term:+$term | }binary($r)"
            done
            ;;
          */*)
            bin=${t%%/*}
            stem=${t##*/}
            stem=${stem%.rs}
            if [ "$stem" = main ] || [ "$stem" = mod ]; then
              term="binary($bin)"
            else
              term="(binary($bin) & test(~$stem::))"
            fi
            ;;
          *) term="binary(${t%.rs})" ;;
        esac
        ;;
    esac
    if [ -z "$term" ]; then
      unfiltered="$unfiltered $f"
    else
      expr="${expr:+$expr | }$term"
    fi
  done
  if [ -n "$unfiltered" ]; then
    echo "job-check: Rust changed and no filter can be built for:$unfiltered" >&2
    echo "job-check: name the test modules or files to run by hand, with cargo nextest run -E." >&2
    echo "job-check: the lib suite, the vault feature and the workspace are never run here." >&2
    exit 2
  fi
  cd modules/veloqrs/rust
  run cargo nextest run -p veloqrs --features synthetic --no-fail-fast --no-tests=pass -E "$expr"
fi

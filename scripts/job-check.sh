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

# The generated bindings follow Rust source, manifests and the generator inputs (the same set
# land-gate.sh regenerates on, owned by scripts/lib/generator-inputs.mjs). A change to one without its
# regenerated set is refused here, in the job, because the landing gate does not run the check. The
# check reads the index, so the regenerated files must be staged.
generator=$(printf '%s\n' "$changed" | node scripts/lib/generator-inputs.mjs "$base") ||
  { echo "job-check: cannot read scripts/lib/generator-inputs.mjs" >&2; exit 1; }
if [ "$generator" = yes ]; then
  fresh=0
  run node scripts/check-bindings-fresh.mjs || fresh=$?
  if [ "$fresh" -eq 75 ]; then
    echo "job-check: the bindings check could not run, so it judged nothing. Fix the tool it names and run it again." >&2
    exit 1
  fi
  if [ "$fresh" -ne 0 ]; then
    echo "job-check: a generator input changed and the bindings are stale." >&2
    echo "job-check: run npm run ffi:generate and node scripts/regenerate-link-files.mjs, then git add the set." >&2
    exit 1
  fi
fi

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

# The contract suites read native, web and config files as text, so no import reaches them. They
# run for every path that pattern names (scripts/lib/contract-paths.regex, read by the landing gate
# too), and the Apple dependency check runs when a manifest or the lockfile changes.
contract_paths=$(cat scripts/lib/contract-paths.regex)
if printf '%s\n' "$changed" | grep -Eq "$contract_paths"; then
  run npx jest --config config/jest.config.js --selectProjects app tooling --runTestsByPath \
    src/__tests__/contracts/nativeContracts.test.ts src/__tests__/bindings/ffiBindingValidation.test.ts \
    src/__tests__/scripts/linkSchemaUnits.test.ts src/__tests__/scripts/docsTranslations.test.ts
fi
if printf '%s\n' "$changed" | grep -Eq '(^|/)Cargo\.(toml|lock)$'; then
  run node scripts/check-apple-crypto.mjs
fi

# The watch code: both Garmin fields' unit tests where the Connect IQ SDK is, else a line saying
# the watch code was not judged.
if printf '%s\n' "$changed" | grep -q '^watch/garmin/'; then
  run scripts/watch-fields-check.sh
fi

# Rust: every changed path under the engine crate becomes a nextest filter term.
rust=$(printf '%s\n' "$changed" | grep -E "^modules/.*(\.rs|\.toml|\.sql|\.lock)$|^modules/veloqrs/rust/" || true)
if [ -n "$rust" ]; then
  expr=
  unfiltered=
  needs_tests=
  for f in $rust; do
    term=
    case $f in
      "$CRATE"/src/lib.rs | "$CRATE"/src/main.rs) ;;
      "$CRATE"/src/*.rs)
        m=${f#"$CRATE"/src/}
        # A file mounted by #[path] takes the module path of its mount line, not of its location.
        if mp=$(node scripts/lib/rust-mount-path.mjs "$CRATE/src" "$m"); then
          term="test(~$mp::)"
        else
          m=${m%.rs}
          m=${m%/mod}
          term="test(~$(printf '%s' "$m" | sed 's|/|::|g')::)"
        fi
        if grep -q '#\[test\]' "$f"; then needs_tests="$needs_tests $f"; fi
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
  # A changed file that holds tests must select some: zero tests there is a filter that matched
  # nothing, not a pass. A changed file with no tests of its own may select none.
  no_tests=pass
  if [ -n "$needs_tests" ]; then
    no_tests=fail
    echo "job-check: these changed files hold tests, so a run that selects none fails:$needs_tests" >&2
  fi
  run cargo nextest run -p veloqrs --features synthetic --no-fail-fast --no-tests="$no_tests" -E "$expr"
fi

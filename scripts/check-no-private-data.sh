#!/usr/bin/env bash
# Refuse to stage personal activity data or credentials.
#
# A real routes.db was committed here once. gitignore did not stop it, because
# gitignore does not apply to files git already tracks and does nothing against
# `git add -f`. This runs against the index, which is the last point where the
# data can still be kept out.
#
# Removing such a file later does not undo it: the blob stays retrievable by SHA
# from any pull request ref, and those cannot be deleted by the repository owner.
#
# The index is only one way in. A worktree runs no hooks until `npm run
# prepare`, a landing merges with hooks off, and CI stages nothing, so the same
# rules also judge the whole tree, a list of paths and every commit of a range.
#
# Usage:
#   check-no-private-data.sh                 the staged paths, for pre-commit
#   check-no-private-data.sh --all           every tracked path, for the gates and CI
#   check-no-private-data.sh --range REV...  every path a commit in the range added or
#                                            changed, so a file deleted again later still
#                                            counts. REV... is what `git log` takes.
#   check-no-private-data.sh --merge         the range a merge brings in, for the merge
#                                            gates: VELOQ_MERGE_BASE..HEAD after a
#                                            fast-forward, HEAD..MERGE_HEAD before a
#                                            merge commit
#   check-no-private-data.sh --stdin         the paths on stdin, one per line

set -euo pipefail

# Git quotes a path holding a non-ASCII byte by default, and the quotes hide the
# extension and the directory from every rule below. The corpus names its files
# after the activity, so that is the common case, not the odd one.
git() { command git -c core.quotePath=off "$@"; }

# Reads NUL-separated paths and writes them one per line. Git still quotes a
# path holding a quote, backslash, tab or newline unless it is read with -z, and
# the quoted form hides the extension and directory from every rule below. A
# newline inside a path cannot be written one per line, so such a path is refused.
lines() {
  local path
  while IFS= read -r -d '' path; do
    case "$path" in
      *$'\n'*)
        echo "check-no-private-data: refusing a path that holds a newline" >&2
        exit 1
        ;;
    esac
    printf '%s\n' "$path"
  done
}

# Every path a commit in the range added or changed. A merge commit lists none
# by default, so a file added while resolving one would pass unseen.
range_paths() {
  git log -z --name-only --format= --diff-filter=ACMR --diff-merges=first-parent "$@" | lines | sort -u
}

# A private key's PEM header in the content of a file, whatever the file is
# named. The staged and range modes read the added lines of their diff, and the
# whole-tree mode reads the index. The stdin mode is given paths and no content.
PEM_HEADER='-----BEGIN ([A-Z0-9]+ )*PRIVATE KEY-----'

# Reads a diff on stdin and prints each file whose added lines carry the header.
pem_in_diff() {
  awk -v re="$PEM_HEADER" '
    /^\+\+\+ b\// { file = substr($0, 7); next }
    /^\+\+\+ /    { next }
    /^\+/ && $0 ~ re { print file }
  ' | sort -u
}

range_pem() {
  git log -p --no-color --format= --diff-filter=ACMR --diff-merges=first-parent "$@" | pem_in_diff
}

case "${1:-}" in
  "")
    staged="$(git diff --cached -z --name-only --diff-filter=ACMR | lines)"
    pem="$(git diff --cached --no-color -p --diff-filter=ACMR | pem_in_diff)"
    hint="Unstage with: git restore --staged <path>"
    ;;
  --all)
    staged="$(git ls-files -z | lines)"
    pem="$(git grep --cached -z -l -E -e "$PEM_HEADER" 2>/dev/null | lines || true)"
    hint="Stop tracking with: git rm --cached <path>, and check whether it was pushed"
    ;;
  --range)
    shift
    staged="$(range_paths "$@")"
    pem="$(range_pem "$@")"
    hint="These commits carry it, so rewrite them before this range goes anywhere"
    ;;
  --merge)
    # The whole-tree guard sees the merged tip only, so a branch that added a
    # file and deleted it again would put the blob into main's history unseen.
    if [ -n "${VELOQ_MERGE_BASE:-}" ]; then
      staged="$(range_paths "$VELOQ_MERGE_BASE..HEAD")"
      pem="$(range_pem "$VELOQ_MERGE_BASE..HEAD")"
    elif git rev-parse -q --verify MERGE_HEAD >/dev/null; then
      staged="$(range_paths HEAD..MERGE_HEAD)"
      pem="$(range_pem HEAD..MERGE_HEAD)"
    else
      exit 0
    fi
    hint="The merged branch carries it, so rewrite the branch before landing it"
    ;;
  --stdin)
    staged="$(cat)"
    pem=""
    hint="Keep these paths out of the repository"
    ;;
  *)
    echo "check-no-private-data: unknown argument $1" >&2
    exit 2
    ;;
esac
[ -n "$staged" ] || exit 0

blocked="$(echo "$staged" |
  grep -iE '\.(gpx|fit|tcx|kml|plt)(\.(gz|bz2|xz|zip))?$' || true)"

# Databases and what sits beside them: a SQLite library in any name, its -wal,
# -shm and -journal sidecars, the copy the engine quarantines as <db>.corrupt-*,
# a whole-library export and an encrypted sealed archive. A library or an
# archive is whole in its own file, and a sidecar holds recent pages, so each is
# as private as the database it came from. The sealed-format test vectors are
# tracked by path and stay allowed; the reviewable SQL fixtures are demo data by
# construction and are guarded by their own test.
blocked="$blocked
$(echo "$staged" |
  grep -iE '\.(db|sqlite3?|veloqdb|veloq|sealed)(\.(gz|bz2|xz|zip))?$|\.(db|veloqdb)-(wal|shm|journal)$|\.(db|sqlite3?|veloqdb)\.corrupt-[^/]*$' |
  grep -vE '^modules/veloqrs/rust/veloqrs/tests/fixtures/sealed/.+\.sealed$' || true)"

# Anything under a private/ directory, whatever it is called.
blocked="$blocked
$(echo "$staged" | grep -E '(^|/)private/' || true)"

# The detection corpora and anything inside them, whatever it is named. A bare
# corpus/ directory is not among them: the engine's corpus tests live in one.
blocked="$blocked
$(echo "$staged" | grep -E '(^|/)(fullcorpus|citycorpus|citycorpus_sections|aussietest|unified-lab)/' || true)"

# A bitwise golden is the detector's output over its corpus, so it carries the
# corpus's places. Only the public corpus's golden may be tracked.
blocked="$blocked
$(echo "$staged" | grep -E '(^|/)[^/]*_bitwise_golden[^/]*$' |
  grep -vE '(^|/)geolife_bitwise_golden\.txt$' || true)"

# Maestro captures, which land under screenshots/ or, from a flow that forgot
# the directory, in the repository root. The store shots under site/static/ are ours.
blocked="$blocked
$(echo "$staged" | grep -iE '^screenshots/|^[^/]+\.png$' || true)"

# A whole-account export: the files a platform's account download holds beside
# its rides, the activity index, the wellness summaries and the archive of ride
# files it nests. Each names the account, so none may be tracked in any folder.
blocked="$blocked
$(echo "$staged" | grep -E '(UDSFile_|summarizedActivities|DI_CONNECT|(^|/)activities\.csv$)|(^|/)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}_[0-9]+\.zip$' || true)"

# Credential files by name, in any directory: a service account key, an Apple
# key or certificate, a keystore, a provisioning profile, a Google services file
# and an OAuth client secret. An env file is a credential too, except an example,
# which is the template a real one is copied from.
blocked="$blocked
$(echo "$staged" | grep -iE '(^|/)[^/]*-firebase-adminsdk-[^/]*\.json$|\.(p8|p12|jks|keystore|mobileprovision)$|(^|/)client_secret[^/]*\.json$|(^|/)google-services\.json$' || true)"

blocked="$blocked
$(echo "$staged" | grep -iE '(^|/)\.env(\.[^/]*)?$' | grep -viE '(^|/)\.env\.(example|sample|template)$' || true)"

# The content rule, for the modes that have a diff or an index to read.
blocked="$blocked
$pem"

blocked="$(echo "$blocked" | grep -v '^$' | sort -u || true)"

if [ -n "$blocked" ]; then
  echo "Refusing to commit personal activity data, captures or credentials:" >&2
  echo "$blocked" | sed 's/^/  /' >&2
  echo >&2
  echo "This data cannot be taken back once pushed. A committed blob stays" >&2
  echo "retrievable by SHA through pull request refs, which survive branch" >&2
  echo "deletion and history rewriting." >&2
  echo >&2
  echo "$hint" >&2
  echo "Test fixtures belong in SQL text (see tests/fixtures/v12_demo.sql)." >&2
  exit 1
fi

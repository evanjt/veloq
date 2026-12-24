#!/bin/bash
# Builds, tests and photographs the lift data field with the Connect IQ SDK.
#
#   field.sh build              compile every product in the manifest, then package bin/veloq-lift.iq
#   field.sh release [device]   compile one release build (default fenix7pro), which a test build cannot stand in for
#   field.sh test [device...]   run the unit tests in the simulator (default fenix7pro)
#   field.sh shots DIR [device...]  screenshot each state into DIR (default fr255s fenix7pro fenix847mm)
#   field.sh memory [device...] peak memory of a 30-set lift (default the 128 KB products)
#
# The SDK comes from ~/.Garmin/ConnectIQ/current-sdk.cfg and the signing key from
# GARMIN_DEVELOPER_KEY, else ~/.Garmin/developer_key.der. Simulator runs need xvfb.

set -u

HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$HERE"
REAL_HOME="${FIELD_REAL_HOME:-$HOME}"
SDK="$(cat "$REAL_HOME/.Garmin/ConnectIQ/current-sdk.cfg" 2> /dev/null)"
KEY="${GARMIN_DEVELOPER_KEY:-$REAL_HOME/.Garmin/developer_key.der}"
export PATH="${SDK%/}/bin:$PATH"
cmd="${1:-}"
shift || true

# A field cannot read its manifest, so the version its menu shows is a constant, and a build
# whose constant differs from the manifest is refused. A field with no such constant has no menu.
if [ "$cmd" = build ] && [ -f "$APP/source/Version.mc" ]; then
    manifest_version="$(sed -n 's/.*<iq:application [^>]* version="\([^"]*\)".*/\1/p' "$APP/manifest.xml")"
    shown_version="$(sed -n 's/.*const VALUE = "\([^"]*\)".*/\1/p' "$APP/source/Version.mc")"
    if [ -z "$manifest_version" ] || [ "$manifest_version" != "$shown_version" ]; then
        echo "Error: manifest.xml version '$manifest_version' differs from source/Version.mc '$shown_version'."
        exit 1
    fi
fi

if ! command -v monkeyc > /dev/null; then
    echo "Error: no Connect IQ SDK. Install one with the SDK manager."
    exit 1
fi
if [ ! -f "$KEY" ]; then
    echo "Error: no signing key at $KEY. Set GARMIN_DEVELOPER_KEY."
    exit 1
fi

# Every bitmap a drawables file names must be tracked, or a fresh clone cannot build the field.
for drawables in "$APP"/resources*/drawables.xml; do
    [ -f "$drawables" ] || continue
    for file in $(sed -n 's/.*<bitmap [^>]*filename="\([^"]*\)".*/\1/p' "$drawables"); do
        path="$(dirname "$drawables")/$file"
        if ! git -C "$HERE" ls-files --error-unmatch "$path" > /dev/null 2>&1; then
            echo "Error: $path is not tracked by git; a fresh clone cannot build the field."
            exit 1
        fi
    done
done

products() {
    sed -n 's/.*<iq:product id="\([^"]*\)".*/\1/p' "$APP/manifest.xml"
}

memory_limit() {
    python3 -c 'import json, sys
c = json.load(open(sys.argv[1]))
print(next(a["memoryLimit"] for a in c["appTypes"] if a["type"] == "datafield"))' \
        "$REAL_HOME/.Garmin/ConnectIQ/Devices/$1/compiler.json"
}

compile() {
    (cd "$APP" && monkeyc -f "$1" -d "$2" -o "$3" -y "$KEY" -w "${@:4}")
}

if [ "$cmd" = build ]; then
    mkdir -p "$APP/bin"
    failed=0
    for device in $(products); do
        if compile monkey.jungle "$device" "$APP/bin/$device.prg" -r > "$APP/bin/$device.log" 2>&1; then
            echo "ok $device"
        else
            echo "FAILED $device"
            cat "$APP/bin/$device.log"
            failed=1
        fi
    done
    [ "$failed" -eq 0 ] || exit 1
    monkeyc -f "$APP/monkey.jungle" -e -r -o "$APP/bin/veloq-lift.iq" -y "$KEY" -w || exit 1
    echo "Packaged $APP/bin/veloq-lift.iq"
    exit 0
fi

# The release build of one product. The test build compiles the test helpers in and the release
# build leaves them out, so only this compile catches a release-only break such as an untagged
# function that calls a helper. Its output goes to a scratch directory, not bin/.
if [ "$cmd" = release ]; then
    device="${1:-fenix7pro}"
    out="$(mktemp -d)"
    if ! compile monkey.jungle "$device" "$out/$device.prg" -r > "$out/build.log" 2>&1 ||
        grep -q 'ERROR' "$out/build.log"; then
        cat "$out/build.log"
        rm -rf "$out"
        echo "Error: the release build does not compile for $device"
        exit 1
    fi
    rm -rf "$out"
    echo "ok $device"
    exit 0
fi

case "$cmd" in
    test | shots | memory) ;;
    *)
        sed -n '2,11p' "$0"
        exit 2
        ;;
esac

for tool in simulator monkeydo Xvfb; do
    if ! command -v "$tool" > /dev/null; then
        echo "Error: $tool not found."
        exit 1
    fi
done

# The simulator always listens on 127.0.0.1:1234 and keys shared memory to a fixed id, so two
# runs on one machine collide. Private network, mount and IPC namespaces give each run its own.
# The outer namespace maps to root to set them up, and the inner one maps back to the real user.
if [ -z "${FIELD_INNER:-}" ] && unshare -rnmi true 2> /dev/null; then
    exec env FIELD_INNER=1 FIELD_REAL_HOME="$HOME" unshare -rnmi bash -c '
        ip link set lo up && mount -t tmpfs tmpfs /tmp &&
        exec unshare -U --map-user="$1" --map-group="$2" bash "$0" "${@:3}"' \
        "$0" "$(id -u)" "$(id -g)" "$cmd" "$@"
fi

# The desktop display is out of reach in the namespace.
if [ -n "${FIELD_INNER:-}" ]; then
    unset DISPLAY
    export JAVA_TOOL_OPTIONS="-Djava.awt.headless=true${JAVA_TOOL_OPTIONS:+ $JAVA_TOOL_OPTIONS}"
fi

SCRATCH="$(mktemp -d)"
SIM_PID=""
cleanup() {
    [ -n "$SIM_PID" ] && kill -TERM -- "-$SIM_PID" 2> /dev/null
    wait 2> /dev/null
    rm -rf "$SCRATCH"
}
trap cleanup EXIT
trap 'exit 1' INT TERM

# The SDK links against the library versions of its release. When the system has moved on,
# point the missing soname at the installed one.
mkdir -p "$SCRATCH/lib"
for missing in $(ldd "$(command -v simulator)" | awk '/not found/ { print $1 }'); do
    base="${missing%%.so*}.so"
    found="$(ldconfig -p | awk -v b="$base" '$1 ~ "^" b "\\." { print $NF; exit }')"
    if [ -z "$found" ]; then
        echo "Error: simulator needs $missing and no $base.* is installed."
        exit 1
    fi
    ln -s "$found" "$SCRATCH/lib/$missing"
done
export LD_LIBRARY_PATH="$SCRATCH/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"

# Newer freetype crashes inside the simulator's bundled hinting interpreter.
cat > "$SCRATCH/fonts.conf" << 'EOF'
<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig>
  <include ignore_missing="yes">/etc/fonts/fonts.conf</include>
  <match target="font">
    <edit name="hinting" mode="assign"><bool>false</bool></edit>
    <edit name="autohint" mode="assign"><bool>false</bool></edit>
    <edit name="hintstyle" mode="assign"><const>hintnone</const></edit>
  </match>
</fontconfig>
EOF
export FONTCONFIG_FILE="$SCRATCH/fonts.conf"

# The simulator keeps a lock and device storage under HOME and TMPDIR and rewrites
# simulator.ini on exit, so a run gets its own of each, linked to the real SDK and devices.
CIQ="$REAL_HOME/.Garmin/ConnectIQ"
mkdir -p "$SCRATCH/home/.Garmin/ConnectIQ" "$SCRATCH/tmp"
for entry in "$CIQ"/*; do
    case "$(basename "$entry")" in
        simulator.ini) cp "$entry" "$SCRATCH/home/.Garmin/ConnectIQ/" ;;
        *) ln -s "$entry" "$SCRATCH/home/.Garmin/ConnectIQ/" ;;
    esac
done

start_simulator() {
    HOME="$SCRATCH/home" TMPDIR="$SCRATCH/tmp" \
        setsid xvfb-run -a -s "-screen 0 1280x1024x24" simulator > "$SCRATCH/sim.log" 2>&1 &
    SIM_PID=$!
    for _ in $(seq 1 60); do
        if grep -q 'SetLayout' "$SCRATCH/sim.log" &&
            awk '$2 ~ /:04D2$/ && $4 == "0A" { f = 1 } END { exit !f }' /proc/net/tcp /proc/net/tcp6; then
            display="$(ls /tmp/.X11-unix 2> /dev/null | sed -n 's/^X//p' | head -1)"
            export DISPLAY=":$display"
            return 0
        fi
        sleep 1
    done
    echo "Error: simulator not ready after 60s"
    cat "$SCRATCH/sim.log"
    exit 1
}

# One preview build per state: the state is a constant in a generated source file.
preview_build() {
    local device="$1" state="$2" out="$3"
    mkdir -p "$SCRATCH/state"
    printf 'const PREVIEW_STATE = %s;\n' "$state" > "$SCRATCH/state/State.mc"
    printf 'base.sourcePath = %s;%s;%s;%s\n' "$HERE/source" "$HERE/shared" "$HERE/preview" "$SCRATCH/state" > "$SCRATCH/preview.jungle"
    compile "monkey.jungle;$SCRATCH/preview.jungle" "$device" "$out" > "$SCRATCH/build.log" 2>&1 || {
        cat "$SCRATCH/build.log"
        exit 1
    }
}

run_for() {
    timeout "$1" monkeydo "$2" "$3" > "$4" 2>&1
}

stop_simulator() {
    kill -TERM -- "-$SIM_PID" 2> /dev/null
    wait "$SIM_PID" 2> /dev/null
    SIM_PID=""
}

start_simulator

if [ "$cmd" = test ]; then
    [ $# -gt 0 ] || set -- fenix7pro
    for device in "$@"; do
        echo "Testing on $device..."
        # The engine's message files, and the fixtures that read them, are test-only: neither is in a build.
        {
            printf 'base.resourcePath = $(base.resourcePath);%s\n' "$HERE/test-resources"
            printf 'base.sourcePath = $(base.sourcePath);%s\n' "$HERE/test-helpers"
        } > "$SCRATCH/test.jungle"
        # A test build that reports an error is refused even when the compiler exits 0.
        if ! compile "monkey.jungle;$SCRATCH/test.jungle" "$device" "$SCRATCH/test.prg" -t > "$SCRATCH/compile.log" 2>&1 ||
            grep -q 'ERROR' "$SCRATCH/compile.log"; then
            cat "$SCRATCH/compile.log"
            echo "Error: the tests do not compile for $device"
            exit 1
        fi
        # The simulator sometimes ends without a result line. That run is tried once more. A run
        # that printed a result is final, so a failed test is never tried again.
        for attempt in 1 2; do
            timeout 120 monkeydo "$SCRATCH/test.prg" "$device" -t | tee "$SCRATCH/result.txt"
            grep -Eq '^(PASSED|FAILED)' "$SCRATCH/result.txt" && break
            [ "$attempt" = 1 ] && echo "No result line from the simulator on $device, trying once more."
        done
        if ! grep -Eq '^PASSED \(passed=[1-9][0-9]*, failed=0, errors=0\)' "$SCRATCH/result.txt"; then
            echo "Unit tests failed on $device"
            tail -20 "$SCRATCH/sim.log"
            exit 1
        fi
    done
    echo "Unit tests passed"
    exit 0
fi

if [ "$cmd" = memory ]; then
    if [ $# -eq 0 ]; then
        for device in $(products); do
            [ "$(memory_limit "$device")" -le 131072 ] && set -- "$@" "$device"
        done
    fi
    for device in "$@"; do
        # A second device in one simulator printed nothing, so each gets a fresh one.
        [ -n "$SIM_PID" ] || start_simulator
        preview_build "$device" 99 "$SCRATCH/memory.prg"
        run_for 50 "$SCRATCH/memory.prg" "$device" "$SCRATCH/memory.txt"
        peak="$(sed -n 's/^memory peak=\([0-9]*\).*/\1/p' "$SCRATCH/memory.txt" | sort -n | tail -1)"
        if [ -z "$peak" ]; then
            echo "Error: no memory reading on $device"
            cat "$SCRATCH/memory.txt"
            exit 1
        fi
        stop_simulator
        limit="$(memory_limit "$device")"
        echo "$device peak $peak of $limit bytes"
        [ "$peak" -lt "$limit" ] || exit 1
    done
    exit 0
fi

out="${1:?shots needs a directory}"
shift
[ $# -gt 0 ] || set -- fr255s fenix7pro fenix847mm
mkdir -p "$out"
names=(waiting working resting resting-open done shared-working shared-resting sending silent long-name away empty press-start paused paused-resting shared-three-working shared-three-resting)
for device in "$@"; do
    for state in "${!names[@]}"; do
        if [ -n "${FIELD_ONLY:-}" ] && [[ " $FIELD_ONLY " != *" ${names[$state]} "* ]]; then continue; fi
        preview_build "$device" "$state" "$SCRATCH/shot.prg"
        timeout 30 monkeydo "$SCRATCH/shot.prg" "$device" > "$SCRATCH/shot.txt" 2>&1 &
        run=$!
        sleep "${FIELD_WAIT:-20}"
        window="$(xdotool search --name 'CIQ Simulator' 2> /dev/null | head -1)"
        if [ -n "$window" ]; then
            import -window "$window" "$out/$device-${names[$state]}.png"
        else
            import -window root "$out/$device-${names[$state]}.png"
        fi
        kill "$run" 2> /dev/null
        wait "$run" 2> /dev/null
        if grep -Eq 'Error|Exception' "$SCRATCH/shot.txt"; then
            echo "Error: ${names[$state]} on $device"
            cat "$SCRATCH/shot.txt"
            exit 1
        fi
        echo "$out/$device-${names[$state]}.png"
    done
done

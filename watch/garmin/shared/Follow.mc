import Toybox.Lang;
import Toybox.Math;

module FollowEarth {
    // Metres in a degree of latitude, as the engine times passes with.
    const METRES_PER_DEGREE = 111319.490793d;
}

// One section line as the follower holds it, both directions of it: its points in metres east and
// north of its first point, its gate headings and each direction's best pass.
//
// All of it is whole bytes in one array, which is what lets a 128 KB watch hold every section the
// engine sends: a float array costs 8 bytes an element and this costs 2 for a point and 1 for a
// second, and an idle section holds no object beyond this one. The array holds, in order:
//   the points' east then north, n signed 16-bit values each in steps of `unit` metres, 0.1 or
//     coarser for a section wider than 3.2 km, low byte first
//   the four headings, signed 16-bit in ten-thousandths
//   one byte, 1 for a forward direction held and 2 for a reverse one, the sum when both
//   each direction held, forward first: a byte for its step in tenths of a second, its best and
//     last time as 24-bit tenths of a second, then n bytes, each the seconds from the point
//     before to this one in whole steps, which a reader adds up in the order the pass meets them
class FollowLine {
    var id as String;
    var name as String;
    // The first point in millionths of a degree.
    var lat0 as Number;
    var lon0 as Number;
    // Metres east in a millionth of a degree of longitude at the first point.
    var eastPerMicro as Float;
    var n as Number = 0;
    var unit as Float = 0.1;
    var data as ByteArray = []b;
    var length as Float = 0.0;
    // The pass in each direction while it is being followed, or null.
    var forward as Following or Null = null;
    var back as Following or Null = null;
    // The directions already announced as approaching, 1 forward and 2 back, until the runner has
    // gone well clear of the gate.
    var announced as Number = 0;

    function initialize(id as String, name as String, lat as Double, lon as Double, points as Array,
            headings as Array, runs as Array) {
        self.id = id;
        self.name = name;
        lat0 = Math.round(lat * 1000000.0d).toNumber();
        lon0 = Math.round(lon * 1000000.0d).toNumber();
        eastPerMicro = (FollowEarth.METRES_PER_DEGREE * Math.cos(Math.toRadians(lat)) / 1000000.0d).toFloat();
        n = points.size() / 2;
        // The directions that fit the line, forward first.
        var held = [null, null];
        for (var i = 0; i < runs.size(); i++) {
            var run = runs[i];
            if (!(run instanceof Array) || (run as Array).size() != 3 + n) { continue; }
            var which = Follow.real((run as Array)[0]) != 0 ? 1 : 0;
            if (held[which] == null) { held[which] = run; }
        }
        var mask = (held[0] != null ? 1 : 0) + (held[1] != null ? 2 : 0);
        if (n < 2 || mask == 0) { return; }
        var reach = 0.0;
        for (var i = 0; i < 2 * n; i++) {
            var v = Follow.real(points[i]).abs();
            if (v > reach) { reach = v; }
        }
        unit = Follow.stepFor(reach, 32000.0);
        var base = 4 * n + 9;
        data = new [base + ((mask & 1) != 0 ? n + 7 : 0) + ((mask & 2) != 0 ? n + 7 : 0)]b;
        for (var i = 0; i < n; i++) {
            Follow.put16(data, 2 * i, Math.round(Follow.real(points[2 * i]) / unit).toNumber());
            Follow.put16(data, 2 * (n + i), Math.round(Follow.real(points[2 * i + 1]) / unit).toNumber());
        }
        for (var i = 0; i < 4; i++) {
            var h = i < headings.size() ? Follow.real(headings[i]) : 0.0;
            Follow.put16(data, 4 * n + 2 * i, Math.round(h * 10000.0).toNumber());
        }
        data[4 * n + 8] = mask;
        for (var which = 0; which < 2; which++) {
            if (held[which] != null) {
                Follow.packRun(data, base, held[which] as Array, n);
                base += n + 7;
            }
        }
        var ax = x(0);
        var ay = y(0);
        for (var i = 1; i < n; i++) {
            var bx = x(i);
            var by = y(i);
            length += Follow.hypot(bx - ax, by - ay);
            ax = bx;
            ay = by;
        }
    }

    // Metres east of the first point to the i-th point.
    function x(i as Number) as Float {
        var v = data[2 * i] | (data[2 * i + 1] << 8);
        return (v >= 32768 ? v - 65536 : v) * unit;
    }

    function y(i as Number) as Float {
        var j = 2 * (n + i);
        var v = data[j] | (data[j + 1] << 8);
        return (v >= 32768 ? v - 65536 : v) * unit;
    }

    // The i-th of the four headings.
    function heading(i as Number) as Float {
        var j = 4 * n + 2 * i;
        var v = data[j] | (data[j + 1] << 8);
        return (v >= 32768 ? v - 65536 : v) / 10000.0;
    }

    // Where a direction's bytes start in `data`, or -1 when the line holds no such direction.
    function record(reverse as Boolean) as Number {
        var mask = data[4 * n + 8];
        if ((mask & (reverse ? 2 : 1)) == 0) { return -1; }
        return 4 * n + 9 + (reverse && (mask & 1) != 0 ? n + 7 : 0);
    }

    // A direction's best or last time at `from`, 1 or 4 bytes into its record, in seconds.
    function time(reverse as Boolean, from as Number) as Float {
        var j = record(reverse) + from;
        return (data[j] | (data[j + 1] << 8) | (data[j + 2] << 16)) / 10.0;
    }

    function following(reverse as Boolean) as Following or Null { return reverse ? back : forward; }

    // Metres east and north of the first point, for a position in degrees.
    function local(lat as Double, lon as Double) as Array<Float> {
        return [((lon * 1000000.0d - lon0) * eastPerMicro).toFloat(),
            ((lat * 1000000.0d - lat0) * FollowEarth.METRES_PER_DEGREE / 1000000.0d).toFloat()];
    }
}

// One direction of one section while it is being followed: on the line, or off it and waiting to
// re-join. It exists from a start until the section is let go, and keeps no copy of the line.
class Following {
    var line as FollowLine;
    var reverse as Boolean;
    var best as Float = 0.0;
    var last as Float = 0.0;

    var state as Number = Follow.ON;
    // The section clock's start: the gate crossing, in the follower's seconds.
    var startAt as Float = 0.0;
    // Metres along the line in the pass's direction, only ever growing while followed.
    var progress as Float = 0.0;
    // When the progress last grew.
    var progressAt as Float = 0.0;
    var offFixes as Number = 0;
    // Metres moved since the progress last grew.
    var stalled as Float = 0.0;
    var offAt as Float = 0.0;
    // The progress when it went off the line, which a re-join has to reach.
    var leftAt as Float = 0.0;
    // The ground re-joins have skipped, which may not pass a tenth of the line.
    var skipped as Float = 0.0;
    var shown as Boolean = false;

    function initialize(line as FollowLine, reverse as Boolean) {
        self.line = line;
        self.reverse = reverse;
        best = line.time(reverse, 1);
        last = line.time(reverse, 4);
    }

    function count() as Number { return line.n; }

    // The reads below decode in place and call nothing: the watch's stack is small and these run
    // inside the loops of the longest frames. `k` counts the points in the pass's order.
    function x(k as Number) as Float {
        var d = line.data;
        var i = 2 * (reverse ? line.n - 1 - k : k);
        var v = d[i] | (d[i + 1] << 8);
        return (v >= 32768 ? v - 65536 : v) * line.unit;
    }

    function y(k as Number) as Float {
        var d = line.data;
        var i = 2 * ((reverse ? line.n - 1 - k : k) + line.n);
        var v = d[i] | (d[i + 1] << 8);
        return (v >= 32768 ? v - 65536 : v) * line.unit;
    }

    // The gate the pass enters by, as [east, north, heading east, heading north]. A reverse pass
    // enters by the end gate, turned round.
    function startGate() as Array<Float> {
        var l = line;
        return reverse ? [x(0), y(0), -l.heading(2), -l.heading(3)] : [x(0), y(0), l.heading(0), l.heading(1)];
    }

    function endGate() as Array<Float> {
        var l = line;
        var n = count() - 1;
        return reverse ? [x(n), y(n), -l.heading(0), -l.heading(1)] : [x(n), y(n), l.heading(2), l.heading(3)];
    }

    function left() as Float { return line.length - progress; }

    // The best pass's clock at metres along, read between the points either side.
    function bestAt(metres as Float) as Float {
        var n = count();
        var d = line.data;
        var rec = line.record(reverse);
        var step = d[rec] / 10.0;
        var ax = x(0);
        var ay = y(0);
        var a0 = 0.0;
        var steps = d[rec + 7];
        for (var k = 0; k + 1 < n; k++) {
            var bx = x(k + 1);
            var by = y(k + 1);
            var a1 = a0 + Follow.hypot(bx - ax, by - ay);
            var more = steps + d[rec + 8 + k];
            if (metres <= a1 || k + 2 == n) {
                var u = a1 > a0 ? (metres - a0) / (a1 - a0) : 0.0;
                if (u < 0) { u = 0.0; }
                if (u > 1) { u = 1.0; }
                return (steps + u * (more - steps)) * step;
            }
            a0 = a1;
            ax = bx;
            ay = by;
            steps = more;
        }
        return steps * step;
    }

    // The nearest place on the line between `lowM` and `highM` metres along, as
    // [metres along, metres away, the segment it lies on]. The points are read in place, in the
    // pass's order, and the locals are few and reused: this is the deepest frame on a watch whose
    // stack is small.
    function nearest(px as Float, py as Float, lowM as Float, highM as Float) as Array {
        var bestDistance = -1.0;
        var bestAlong = lowM;
        var bestSegment = 0;
        var d = line.data;
        // The byte of the pass's first point, east, and the north of it is 2 * line.n bytes on.
        var at = reverse ? 2 * (line.n - 1) : 0;
        var v = d[at] | (d[at + 1] << 8);
        var ax = (v >= 32768 ? v - 65536 : v) * line.unit;
        v = d[at + 2 * line.n] | (d[at + 2 * line.n + 1] << 8);
        var ay = (v >= 32768 ? v - 65536 : v) * line.unit;
        var a0 = 0.0;
        for (var k = 0; k + 1 < line.n; k++) {
            at += reverse ? -2 : 2;
            v = d[at] | (d[at + 1] << 8);
            var bx = (v >= 32768 ? v - 65536 : v) * line.unit;
            v = d[at + 2 * line.n] | (d[at + 2 * line.n + 1] << 8);
            var by = (v >= 32768 ? v - 65536 : v) * line.unit;
            var vx = bx - ax;
            var vy = by - ay;
            var span = Math.sqrt(vx * vx + vy * vy).toFloat();
            var a1 = a0 + span;
            if (a1 >= lowM) {
                if (a0 > highM) { break; }
                var u = span > 0 ? ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy) : 0.0;
                var low = span > 0 && a0 < lowM ? (lowM - a0) / span : 0.0;
                var high = span > 0 && a1 > highM ? (highM - a0) / span : 1.0;
                if (u < low) { u = low; }
                if (u > high) { u = high; }
                // The segment's own vector is spent, so the miss distance reuses it.
                vx = px - (ax + u * vx);
                vy = py - (ay + u * vy);
                v = Math.sqrt(vx * vx + vy * vy).toFloat();
                if (bestDistance < 0 || v < bestDistance) {
                    bestDistance = v;
                    bestAlong = a0 + u * span;
                    bestSegment = k;
                }
            }
            a0 = a1;
            ax = bx;
            ay = by;
        }
        return [bestAlong, bestDistance < 0 ? 1000000000.0 : bestDistance, bestSegment];
    }
}

// Follows the athlete's sections through a run from one position a second, and says which one the
// screen shows. It draws nothing, stores nothing and sends nothing: the field hands it the sections
// and each fix with the clock, and reads back what to show.
//
// The clock is elapsed time, which runs on through a pause as the engine's section time does.
//
// A section as handed in, a dictionary:
//   "id"  its id, and "name" the name the athlete sees
//   "o"   the line's first point, [latitude, longitude] in degrees
//   "p"   the line's points in metres east and north of the first, flat: e0, n0, e1, n1, ...
//   "h"   the start gate's heading then the end gate's, each east then north, in the line's direction
//   "d"   one entry for each direction with a time: [reverse, best, last, s0, s1, ...], reverse 1
//         when the pass runs the line from its last point, best and last its times in seconds, and
//         s the best pass's seconds at each point in the order the pass meets them
class Follow {
    enum {
        IDLE,
        ON,
        OFF
    }

    // How far from the line a fix may lie and still be on it.
    const CORRIDOR_M = 50.0;
    // A start is taken only this far along the line from its start gate.
    const START_WINDOW_M = 50.0;
    // The least ground between two fixes that counts as moving.
    const MOVING_M = 0.5;
    // The cosine of the widest angle between the movement and the line at a start, 60 degrees.
    const START_COSINE = 0.5;
    // The window the nearest place is searched in, behind and ahead of the progress.
    const BEHIND_M = 50.0;
    const AHEAD_M = 250.0;
    // Off the line for this many fixes in a row, or this much ground with no new progress, and the
    // section waits to be re-joined.
    const OFF_FIXES = 10;
    const STALL_M = 150.0;
    // How long a section off its line is kept for a re-join.
    const REJOIN_S = 300.0;
    // The share of the line covered before the end gate finishes it.
    const FINISH_SHARE = 0.9;
    // How near the line's last point a finish lies.
    const END_M = 50.0;
    // The ground covered before a section is shown, or half of a shorter line.
    const SHOW_M = 100.0;
    // Another section takes the screen only with this much less ground left.
    const SWITCH_M = 50.0;
    // How long a finish holds the screen.
    const FINISH_HOLD_S = 10.0;
    // Below this a speed is a stop, and a time taken back to a gate uses this instead.
    const SLOWEST_MPS = 0.5;
    // A start is announced from this far from its gate, once until the runner is this much further
    // out again.
    const ALERT_M = 50.0;
    const ALERT_REARM_M = 200.0;
    // Announcements this close together are one, for the section whose gate is nearest.
    const ALERT_GAP_S = 30.0;

    // The sections held, which cost only their bytes until one is being run.
    var lines as Array<FollowLine> = [] as Array<FollowLine>;
    // Stands in for each direction that is not being followed, so a start is looked for without
    // making an object of every section on every fix.
    var mProbe as Following or Null = null;
    // The section on screen, or null.
    var mOn as Following or Null = null;
    // The finish on screen until mDoneUntil, or null.
    var mDone as Dictionary or Null = null;
    var mDoneUntil as Float = 0.0;
    // The last finish that was shown, by name and seconds, and how many there have been.
    var lastName as String or Null = null;
    var lastTime as Float = 0.0;
    var finished as Number = 0;
    var mPrevAt as Float or Null = null;
    var mPrevLat as Double = 0.0d;
    var mPrevLon as Double = 0.0d;
    // Whether an approaching start is announced at all.
    var alerts as Boolean = true;
    // The announcement waiting to be shown, { "name", "best" }, and when the last one was made.
    var mAlert as Dictionary or Null = null;
    var mAlertAt as Float = -1000.0;
    // What happened, each as [kind, id, reverse, seconds], when a test asks for it by setting [].
    var log as Array or Null = null;

    function initialize(sections as Array) {
        for (var i = 0; i < sections.size(); i++) {
            var section = sections[i];
            if (section instanceof Dictionary) { add(section as Dictionary); }
        }
    }

    function add(section as Dictionary) as Void {
        var id = section["id"];
        var name = section["name"];
        var origin = section["o"];
        var points = section["p"];
        var headings = section["h"];
        var directions = section["d"];
        if (!(id instanceof String) || !(origin instanceof Array) || (origin as Array).size() < 2 ||
                !(points instanceof Array) || (points as Array).size() < 4 ||
                !(headings instanceof Array) || !(directions instanceof Array)) {
            return;
        }
        var o = origin as Array;
        var line = new FollowLine(id as String, name instanceof String ? name as String : id as String,
            degrees(o[0]), degrees(o[1]), points as Array, headings as Array, directions as Array);
        if (line.length <= 0) { return; }
        lines.add(line);
        if (mProbe == null) { mProbe = new Following(line, line.record(false) >= 0 ? false : true); }
    }

    // One fix: elapsed seconds and the position in degrees.
    function fix(t as Float, lat as Double, lon as Double) as Void {
        var moved = 0.0;
        var dt = 0.0;
        if (mPrevAt != null) {
            dt = t - (mPrevAt as Float);
            var eastPerDegree = FollowEarth.METRES_PER_DEGREE * Math.cos(Math.toRadians(lat));
            moved = hypot(((lon - mPrevLon) * eastPerDegree).toFloat(),
                ((lat - mPrevLat) * FollowEarth.METRES_PER_DEGREE).toFloat());
        }
        for (var i = 0; i < lines.size(); i++) {
            var line = lines[i];
            for (var r = 0; r < 2; r++) {
                var reverse = r == 1;
                var f = line.following(reverse);
                if (f == null) {
                    if (line.record(reverse) >= 0) { tryStart(line, reverse, t, lat, lon, moved, dt); }
                } else if (f.state == OFF) {
                    // Called from here and not from the re-join, to spare the watch's stack a frame.
                    if (rejoin(f, t, lat, lon, dt)) { advance(f, t, lat, lon, 0.0, dt); }
                } else {
                    advance(f, t, lat, lon, moved, dt);
                }
            }
        }
        approach(t, lat, lon, moved, dt);
        mPrevAt = t;
        mPrevLat = lat;
        mPrevLon = lon;
        choose();
    }

    // The announcement waiting, or null, handed over once.
    function takeAlert() as Dictionary or Null {
        var a = mAlert;
        mAlert = null;
        return a;
    }

    // Sets an announcement when the runner is within ALERT_M of a start gate, behind it and
    // heading at it, and no section is being followed. A gate is announced once until the runner
    // is ALERT_M + ALERT_REARM_M from it. Reads only the start gates the follower already checks.
    function approach(t as Float, lat as Double, lon as Double, moved as Float, dt as Float) as Void {
        if (mPrevAt == null || dt <= 0) { return; }
        var following = false;
        var pick = null;
        var pickReverse = false;
        var pickAway = ALERT_M + 1.0;
        var marks = [];
        for (var i = 0; i < lines.size(); i++) {
            var line = lines[i];
            if (line.forward != null || line.back != null) { following = true; }
            var here = line.local(lat, lon);
            var before = line.local(mPrevLat, mPrevLon);
            var mx = here[0] - before[0];
            var my = here[1] - before[1];
            var travel = hypot(mx, my);
            for (var r = 0; r < 2; r++) {
                var reverse = r == 1;
                var bit = reverse ? 2 : 1;
                if (line.record(reverse) < 0) { continue; }
                var last = line.n - 1;
                var gx = reverse ? line.x(last) : line.x(0);
                var gy = reverse ? line.y(last) : line.y(0);
                var hx = reverse ? -line.heading(2) : line.heading(0);
                var hy = reverse ? -line.heading(3) : line.heading(1);
                var dx = gx - here[0];
                var dy = gy - here[1];
                var away = hypot(dx, dy);
                if (away > ALERT_M + ALERT_REARM_M) {
                    line.announced = line.announced & ~bit;
                    continue;
                }
                if ((line.announced & bit) != 0 || away > ALERT_M || travel < MOVING_M) { continue; }
                // Behind the gate, moving along its heading and towards it.
                if (-dx * hx - dy * hy >= 0) { continue; }
                if ((mx * hx + my * hy) / (travel * hypot(hx, hy)) < START_COSINE) { continue; }
                if (away > 0 && (mx * dx + my * dy) / (travel * away) < START_COSINE) { continue; }
                marks.add([line, bit]);
                if (away < pickAway) {
                    pickAway = away;
                    pick = line;
                    pickReverse = reverse;
                }
            }
        }
        if (following || pick == null) { return; }
        for (var m = 0; m < marks.size(); m++) {
            var mark = marks[m] as Array;
            var marked = mark[0] as FollowLine;
            marked.announced = marked.announced | (mark[1] as Number);
        }
        if (!alerts || t - mAlertAt < ALERT_GAP_S) { return; }
        var chosen = pick as FollowLine;
        var best = chosen.time(pickReverse, 1);
        mAlert = { "name" => chosen.name, "best" => best > 0 ? best : null };
        mAlertAt = t;
    }

    // The activity ended: a section within reach of its end finishes there, and the rest go.
    function end(t as Float) as Void {
        for (var i = 0; i < lines.size(); i++) {
            for (var r = 0; r < 2; r++) {
                var f = lines[i].following(r == 1);
                if (f == null) { continue; }
                if (nearEnd(f)) {
                    finish(f, projectedEnd(f), t);
                } else {
                    drop(f, t);
                }
            }
        }
        mPrevAt = null;
        choose();
    }

    // A section is being followed, or a finish is on screen, so the sections are not swapped under
    // the athlete.
    function busy() as Boolean {
        if (mOn != null || mDone != null) { return true; }
        for (var i = 0; i < lines.size(); i++) {
            if (lines[i].forward != null || lines[i].back != null) { return true; }
        }
        return false;
    }

    // What the screen shows at `t`, or null for nothing. A finish is
    // { "k" => "finish", "id", "name", "time", "best", "last", "frac" }, the two gaps in seconds,
    // positive when slower and null with no time to compare. A section being run is
    // { "k" => "on" or "off", "id", "name", "time", "gap", "frac" }, the gap to the best at the
    // same place, null while off the line or with no best, and the share of the line covered.
    function screen(t as Float) as Dictionary or Null {
        if (mDone != null) {
            if (t < mDoneUntil) { return mDone; }
            mDone = null;
        }
        var f = mOn;
        if (f == null) { return null; }
        var time = t - f.startAt;
        var on = f.state == ON;
        return {
            "k" => on ? "on" : "off",
            "id" => f.line.id,
            "name" => f.line.name,
            "time" => time,
            "gap" => (on && f.best > 0 ? time - f.bestAt(f.progress) : null),
            "frac" => f.progress / f.line.length
        };
    }

    function tryStart(line as FollowLine, reverse as Boolean, t as Float, lat as Double, lon as Double,
            moved as Float, dt as Float) as Void {
        if (mPrevAt == null || moved < MOVING_M || dt <= 0) { return; }
        var f = mProbe as Following;
        f.line = line;
        f.reverse = reverse;
        var gate = f.startGate();
        var here = line.local(lat, lon);
        var dx = here[0] - gate[0];
        var dy = here[1] - gate[1];
        // Cheap first: a start lies within the window and the corridor of the gate.
        var reach = START_WINDOW_M + CORRIDOR_M;
        if (dx * dx + dy * dy > reach * reach) { return; }
        var side = dx * gate[2] + dy * gate[3];
        if (side <= 0) { return; }
        var near = f.nearest(here[0], here[1], 0.0, START_WINDOW_M);
        if ((near[1] as Float) > CORRIDOR_M) { return; }
        var before = line.local(mPrevLat, mPrevLon);
        var mx = here[0] - before[0];
        var my = here[1] - before[1];
        var k = near[2] as Number;
        var vx = f.x(k + 1) - f.x(k);
        var vy = f.y(k + 1) - f.y(k);
        var norms = hypot(mx, my) * hypot(vx, vy);
        if (norms <= 0 || (mx * vx + my * vy) / norms < START_COSINE) { return; }
        var sideBefore = (before[0] - gate[0]) * gate[2] + (before[1] - gate[1]) * gate[3];
        var startAt;
        if (sideBefore <= 0) {
            startAt = (mPrevAt as Float) + dt * (-sideBefore / (side - sideBefore));
        } else {
            startAt = t - (near[0] as Float) / slowest(moved / dt);
        }
        var started = new Following(line, reverse);
        if (reverse) { line.back = started; } else { line.forward = started; }
        started.startAt = startAt;
        started.progress = near[0] as Float;
        started.progressAt = t;
        note("start", started, startAt);
        seen(started);
    }

    function advance(f as Following, t as Float, lat as Double, lon as Double, moved as Float,
            dt as Float) as Void {
        var here = f.line.local(lat, lon);
        var behind = f.progress - BEHIND_M;
        var near = f.nearest(here[0], here[1], behind < 0 ? 0.0 : behind, f.progress + AHEAD_M);
        var distance = near[1] as Float;
        var place = near[0] as Float;
        if (distance > CORRIDOR_M) {
            f.offFixes += 1;
        } else {
            f.offFixes = 0;
        }
        if (distance <= CORRIDOR_M && place > f.progress) {
            f.progress = place;
            f.progressAt = t;
            f.stalled = 0.0;
        } else {
            f.stalled += moved;
        }
        seen(f);
        if (f.progress >= FINISH_SHARE * f.line.length) {
            var gate = f.endGate();
            var dx = here[0] - gate[0];
            var dy = here[1] - gate[1];
            var side = dx * gate[2] + dy * gate[3];
            if (side > 0 && hypot(dx, dy) <= END_M) {
                var finishAt = t;
                if (mPrevAt != null && dt > 0) {
                    var before = f.line.local(mPrevLat, mPrevLon);
                    var sideBefore = (before[0] - gate[0]) * gate[2] + (before[1] - gate[1]) * gate[3];
                    if (sideBefore <= 0) {
                        finishAt = (mPrevAt as Float) + dt * (-sideBefore / (side - sideBefore));
                    } else {
                        finishAt = t - side / slowest(moved / dt);
                    }
                }
                finish(f, finishAt, t);
                return;
            }
        }
        if (f.offFixes >= OFF_FIXES || f.stalled >= STALL_M) {
            if (nearEnd(f)) {
                finish(f, projectedEnd(f), t);
                return;
            }
            f.state = OFF;
            f.offAt = t;
            f.leftAt = f.progress;
            note("off", f, t);
        }
    }

    // Off the line: taken back within the corridor at or beyond where it left, unless that skips
    // more than a tenth of the line, and let go after REJOIN_S.
    function rejoin(f as Following, t as Float, lat as Double, lon as Double, dt as Float) as Boolean {
        if (t - f.offAt > REJOIN_S) {
            drop(f, t);
            return false;
        }
        var here = f.line.local(lat, lon);
        var near = f.nearest(here[0], here[1], f.leftAt, f.line.length);
        if ((near[1] as Float) > CORRIDOR_M) { return false; }
        var skip = (near[0] as Float) - f.progress;
        if (skip > 0) {
            if (f.skipped + skip > (1.0 - FINISH_SHARE) * f.line.length) { return false; }
            f.skipped += skip;
        }
        f.state = ON;
        f.offFixes = 0;
        f.stalled = 0.0;
        if ((near[0] as Float) > f.progress) {
            f.progress = near[0] as Float;
        }
        f.progressAt = t;
        note("back", f, t);
        return true;
    }

    // Covered enough and within reach of the end gate.
    function nearEnd(f as Following) as Boolean {
        return f.progress >= FINISH_SHARE * f.line.length && f.left() <= END_M;
    }

    // The time at the end gate, taken on from the progress at the section's own average speed.
    function projectedEnd(f as Following) as Float {
        var span = f.progressAt - f.startAt;
        var speed = span > 0 ? f.progress / span : SLOWEST_MPS;
        return f.progressAt + f.left() / slowest(speed);
    }

    function finish(f as Following, finishAt as Float, t as Float) as Void {
        var time = finishAt - f.startAt;
        note("finish", f, time);
        if (f.shown) {
            mDone = {
                "k" => "finish",
                "id" => f.line.id,
                "name" => f.line.name,
                "time" => time,
                "best" => f.best > 0 ? time - f.best : null,
                "last" => f.last > 0 ? time - f.last : null,
                "frac" => 1.0
            };
            mDoneUntil = t + FINISH_HOLD_S;
            lastName = f.line.name;
            lastTime = time;
            finished += 1;
        }
        release(f);
    }

    function drop(f as Following, t as Float) as Void {
        note("drop", f, t);
        release(f);
    }

    // The pass is over: the section goes back to costing only its bytes.
    function release(f as Following) as Void {
        f.state = IDLE;
        f.shown = false;
        if (f.reverse) { f.line.back = null; } else { f.line.forward = null; }
    }

    function seen(f as Following) as Void {
        var length = f.line.length;
        if (!f.shown && f.progress >= (length < 2 * SHOW_M ? length / 2 : SHOW_M)) { f.shown = true; }
    }

    // The section on screen: the one with the least ground left, changed only when another has
    // SWITCH_M less.
    function choose() as Void {
        var held = mOn;
        if (held != null && (held.state == IDLE || !held.shown)) { held = null; }
        var nearest = null;
        for (var i = 0; i < lines.size(); i++) {
            for (var r = 0; r < 2; r++) {
                var f = lines[i].following(r == 1);
                if (f == null || !f.shown) { continue; }
                if (nearest == null || f.left() < (nearest as Following).left()) { nearest = f; }
            }
        }
        if (held == null ||
                (nearest != null && (nearest as Following).left() <= (held as Following).left() - SWITCH_M)) {
            held = nearest;
        }
        mOn = held;
    }

    function note(kind as String, f as Following, value as Float) as Void {
        var kept = log;
        if (kept != null) { kept.add([kind, f.line.id, f.reverse, value]); }
    }

    function slowest(speed as Float) as Float { return speed < SLOWEST_MPS ? SLOWEST_MPS : speed; }

    // The step a 16-bit value is stored in so `most` fits under `steps`: a tenth, or coarser.
    static function stepFor(most as Float, steps as Float) as Float {
        var step = most / steps;
        return step < 0.1 ? 0.1 : step;
    }

    // Stores a 16-bit value low byte first at the byte `at`, held to what 16 bits carry.
    static function put16(bytes as ByteArray, at as Number, value as Number) as Void {
        var v = value;
        if (v < -32768) { v = -32768; }
        if (v > 65535) { v = 65535; }
        if (v < 0) { v += 65536; }
        bytes[at] = v & 0xFF;
        bytes[at + 1] = (v >> 8) & 0xFF;
    }

    // Stores a direction at `base`: its step, its best and last in tenths of a second, then the
    // seconds at each of `n` points as whole steps from the point before. A step is rounded
    // against the seconds already stored, so a point is never more than half a step out.
    static function packRun(bytes as ByteArray, base as Number, run as Array, n as Number) as Void {
        var widest = 0;
        var before = 0;
        for (var k = 0; k < n; k++) {
            var tenths = Math.round(real(run[3 + k]) * 10.0).toNumber();
            if (tenths - before > widest) { widest = tenths - before; }
            before = tenths;
        }
        var step = (widest + 249) / 250;
        if (step < 1) { step = 1; }
        if (step > 255) { step = 255; }
        bytes[base] = step;
        for (var j = 0; j < 2; j++) {
            var v = Math.round(real(run[1 + j]) * 10.0).toNumber();
            if (v < 0) { v = 0; }
            if (v > 16777215) { v = 16777215; }
            bytes[base + 1 + 3 * j] = v & 0xFF;
            bytes[base + 2 + 3 * j] = (v >> 8) & 0xFF;
            bytes[base + 3 + 3 * j] = (v >> 16) & 0xFF;
        }
        var held = 0;
        for (var k = 0; k < n; k++) {
            var tenths = Math.round(real(run[3 + k]) * 10.0).toNumber();
            var whole = Math.round((tenths - held).toFloat() / step).toNumber();
            if (whole < 0) { whole = 0; }
            if (whole > 255) { whole = 255; }
            bytes[base + 7 + k] = whole;
            held += whole * step;
        }
    }

    static function hypot(x as Float, y as Float) as Float { return Math.sqrt(x * x + y * y).toFloat(); }

    static function real(value) as Float {
        if (value instanceof Number || value instanceof Long || value instanceof Float ||
                value instanceof Double) {
            return value.toFloat();
        }
        return 0.0;
    }

    static function degrees(value) as Double {
        if (value instanceof Number || value instanceof Long || value instanceof Float ||
                value instanceof Double) {
            return value.toDouble();
        }
        return 0.0d;
    }
}

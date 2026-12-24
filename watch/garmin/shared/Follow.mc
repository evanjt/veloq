import Toybox.Lang;
import Toybox.Math;

module FollowEarth {
    // Metres in a degree of latitude, as the engine times passes with.
    const METRES_PER_DEGREE = 111319.490793d;
}

// One section line as the follower holds it: its points in metres east and north of its first
// point, the ground along it to each point, and its two gate headings.
class FollowLine {
    var id as String;
    var name as String;
    var lat0 as Double;
    var lon0 as Double;
    // Metres east in a degree of longitude at the first point.
    var eastPerDegree as Double;
    var xs as Array<Float> = [] as Array<Float>;
    var ys as Array<Float> = [] as Array<Float>;
    var along as Array<Float> = [] as Array<Float>;
    var length as Float = 0.0;
    // The start gate's heading then the end gate's, each east then north, in the line's direction.
    var heads as Array<Float> = [] as Array<Float>;

    function initialize(id as String, name as String, lat as Double, lon as Double, points as Array,
            headings as Array) {
        self.id = id;
        self.name = name;
        lat0 = lat;
        lon0 = lon;
        eastPerDegree = (FollowEarth.METRES_PER_DEGREE * Math.cos(Math.toRadians(lat))).toDouble();
        for (var i = 0; i + 1 < points.size(); i += 2) {
            var x = Follow.real(points[i]);
            var y = Follow.real(points[i + 1]);
            if (xs.size() > 0) {
                var last = xs.size() - 1;
                length += Follow.hypot(x - xs[last], y - ys[last]);
            }
            xs.add(x);
            ys.add(y);
            along.add(length);
        }
        for (var i = 0; i < 4; i++) { heads.add(i < headings.size() ? Follow.real(headings[i]) : 0.0); }
    }

    // Metres east and north of the first point, for a position in degrees.
    function local(lat as Double, lon as Double) as Array<Float> {
        return [((lon - lon0) * eastPerDegree).toFloat(),
            ((lat - lat0) * FollowEarth.METRES_PER_DEGREE).toFloat()];
    }
}

// One direction of one section, followed on its own: idle until a start, then on the line, or off
// it and waiting to re-join.
class Following {
    var line as FollowLine;
    var reverse as Boolean;
    // The best pass's seconds at each point, in the order the pass meets them.
    var seconds as Array<Float>;
    var best as Float;
    var last as Float;

    var state as Number = Follow.IDLE;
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
    var shown as Boolean = false;

    function initialize(line as FollowLine, reverse as Boolean, seconds as Array<Float>, best as Float,
            last as Float) {
        self.line = line;
        self.reverse = reverse;
        self.seconds = seconds;
        self.best = best;
        self.last = last;
    }

    function count() as Number { return line.xs.size(); }

    // The line index of the pass's k-th point.
    function at(k as Number) as Number { return reverse ? line.xs.size() - 1 - k : k; }

    function x(k as Number) as Float { return line.xs[at(k)]; }

    function y(k as Number) as Float { return line.ys[at(k)]; }

    // Metres along the line to the pass's k-th point, in the pass's direction.
    function along(k as Number) as Float {
        return reverse ? line.length - line.along[at(k)] : line.along[k];
    }

    // The gate the pass enters by, as [east, north, heading east, heading north]. A reverse pass
    // enters by the end gate, turned round.
    function startGate() as Array<Float> {
        var h = line.heads;
        return reverse ? [x(0), y(0), -h[2], -h[3]] : [x(0), y(0), h[0], h[1]];
    }

    function endGate() as Array<Float> {
        var h = line.heads;
        var n = count() - 1;
        return reverse ? [x(n), y(n), -h[0], -h[1]] : [x(n), y(n), h[2], h[3]];
    }

    function left() as Float { return line.length - progress; }

    // The best pass's clock at metres along, read between the points either side.
    function bestAt(metres as Float) as Float {
        var n = count();
        for (var k = 0; k + 1 < n; k++) {
            var a1 = along(k + 1);
            if (metres <= a1 || k + 2 == n) {
                var a0 = along(k);
                var span = a1 - a0;
                var u = span > 0 ? (metres - a0) / span : 0.0;
                if (u < 0) { u = 0.0; }
                if (u > 1) { u = 1.0; }
                return seconds[k] + u * (seconds[k + 1] - seconds[k]);
            }
        }
        return seconds.size() > 0 ? seconds[seconds.size() - 1] : 0.0;
    }

    // The nearest place on the line between `lowM` and `highM` metres along, as
    // [metres along, metres away, the segment it lies on].
    function nearest(px as Float, py as Float, lowM as Float, highM as Float) as Array {
        var bestDistance = -1.0;
        var bestAlong = lowM;
        var bestSegment = 0;
        var n = count();
        for (var k = 0; k + 1 < n; k++) {
            var a0 = along(k);
            var a1 = along(k + 1);
            if (a1 < lowM) { continue; }
            if (a0 > highM) { break; }
            var ax = x(k);
            var ay = y(k);
            var vx = x(k + 1) - ax;
            var vy = y(k + 1) - ay;
            var span = a1 - a0;
            var length2 = vx * vx + vy * vy;
            var u = length2 > 0 ? ((px - ax) * vx + (py - ay) * vy) / length2 : 0.0;
            var low = span > 0 && a0 < lowM ? (lowM - a0) / span : 0.0;
            var high = span > 0 && a1 > highM ? (highM - a0) / span : 1.0;
            if (u < low) { u = low; }
            if (u > high) { u = high; }
            var d = Follow.hypot(px - (ax + u * vx), py - (ay + u * vy));
            if (bestDistance < 0 || d < bestDistance) {
                bestDistance = d;
                bestAlong = a0 + u * span;
                bestSegment = k;
            }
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

    var followings as Array<Following> = [] as Array<Following>;
    // The section on screen, or null.
    var mOn as Following or Null = null;
    // The finish on screen until mDoneUntil, or null.
    var mDone as Dictionary or Null = null;
    var mDoneUntil as Float = 0.0;
    var mPrevAt as Float or Null = null;
    var mPrevLat as Double = 0.0d;
    var mPrevLon as Double = 0.0d;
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
            degrees(o[0]), degrees(o[1]), points as Array, headings as Array);
        if (line.length <= 0) { return; }
        var runs = directions as Array;
        for (var i = 0; i < runs.size(); i++) {
            var run = runs[i];
            if (!(run instanceof Array) || (run as Array).size() != 3 + line.xs.size()) { continue; }
            var r = run as Array;
            var seconds = [] as Array<Float>;
            for (var k = 3; k < r.size(); k++) { seconds.add(real(r[k])); }
            followings.add(new Following(line, real(r[0]) != 0, seconds, real(r[1]), real(r[2])));
        }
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
        for (var i = 0; i < followings.size(); i++) {
            var f = followings[i];
            if (f.state == IDLE) {
                tryStart(f, t, lat, lon, moved, dt);
            } else if (f.state == OFF) {
                rejoin(f, t, lat, lon, moved, dt);
            } else {
                advance(f, t, lat, lon, moved, dt);
            }
        }
        mPrevAt = t;
        mPrevLat = lat;
        mPrevLon = lon;
        choose();
    }

    // The activity ended: a section within reach of its end finishes there, and the rest go.
    function end(t as Float) as Void {
        for (var i = 0; i < followings.size(); i++) {
            var f = followings[i];
            if (f.state == IDLE) { continue; }
            if (nearEnd(f)) {
                finish(f, projectedEnd(f), t);
            } else {
                drop(f, t);
            }
        }
        mPrevAt = null;
        choose();
    }

    // What the screen shows at `t`, or null for nothing. A finish is
    // { "k" => "finish", "id", "name", "time", "best", "last" }, the two gaps in seconds, positive
    // when slower. A section being run is { "k" => "on" or "off", "id", "name", "time", "gap" },
    // the gap to the best at the same place and null while off the line.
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
            "gap" => (on ? time - f.bestAt(f.progress) : null)
        };
    }

    function tryStart(f as Following, t as Float, lat as Double, lon as Double, moved as Float,
            dt as Float) as Void {
        if (mPrevAt == null || moved < MOVING_M || dt <= 0) { return; }
        var gate = f.startGate();
        var here = f.line.local(lat, lon);
        var dx = here[0] - gate[0];
        var dy = here[1] - gate[1];
        // Cheap first: a start lies within the window and the corridor of the gate.
        var reach = START_WINDOW_M + CORRIDOR_M;
        if (dx * dx + dy * dy > reach * reach) { return; }
        var side = dx * gate[2] + dy * gate[3];
        if (side <= 0) { return; }
        var near = f.nearest(here[0], here[1], 0.0, START_WINDOW_M);
        if ((near[1] as Float) > CORRIDOR_M) { return; }
        var before = f.line.local(mPrevLat, mPrevLon);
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
        f.state = ON;
        f.startAt = startAt;
        f.progress = near[0] as Float;
        f.progressAt = t;
        f.offFixes = 0;
        f.stalled = 0.0;
        f.shown = false;
        note("start", f, startAt);
        seen(f);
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

    // Off the line: taken back within the corridor at or beyond where it left, let go after
    // REJOIN_S.
    function rejoin(f as Following, t as Float, lat as Double, lon as Double, moved as Float,
            dt as Float) as Void {
        if (t - f.offAt > REJOIN_S) {
            drop(f, t);
            return;
        }
        var here = f.line.local(lat, lon);
        var near = f.nearest(here[0], here[1], f.leftAt, f.line.length);
        if ((near[1] as Float) > CORRIDOR_M) { return; }
        f.state = ON;
        f.offFixes = 0;
        f.stalled = 0.0;
        if ((near[0] as Float) > f.progress) {
            f.progress = near[0] as Float;
        }
        f.progressAt = t;
        note("back", f, t);
        advance(f, t, lat, lon, 0.0, dt);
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
                "best" => time - f.best,
                "last" => time - f.last
            };
            mDoneUntil = t + FINISH_HOLD_S;
        }
        f.state = IDLE;
        f.shown = false;
    }

    function drop(f as Following, t as Float) as Void {
        note("drop", f, t);
        f.state = IDLE;
        f.shown = false;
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
        for (var i = 0; i < followings.size(); i++) {
            var f = followings[i];
            if (f.state == IDLE || !f.shown) { continue; }
            if (nearest == null || f.left() < (nearest as Following).left()) { nearest = f; }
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

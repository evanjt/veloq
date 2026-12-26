import Toybox.Graphics;
import Toybox.Lang;
import Toybox.WatchUi;

// What the screen says while a planned workout is followed, as rows in the run screen's five
// slots. The parts and their order are the phone's step line: the step and the count, the target,
// what is left, then the next step. Nothing is coloured for being off target and nothing alarms.
class WorkoutScreen {
    var mStrings as Dictionary = {};

    function text(id as ResourceId) as String {
        var found = mStrings.get(id);
        if (found == null) {
            found = WatchUi.loadResource(id) as String;
            mStrings.put(id, found);
        }
        return found as String;
    }

    // The five rows: the head holds Paused or the live figure, then the step, the target, what is
    // left and the next step. `live` is 0 when no reading is in hand.
    function rows(w as Workout, seconds as Number, metres as Float, live as Number, paused as Boolean) as Array {
        var out = [row(head(w, live, paused), [Graphics.FONT_TINY], 0)];
        for (var i = 0; i < RunScreen.SLOTS; i++) { out.add(row("", RunScreen.BANDS[i] as Array, 0)); }
        if (w.over()) {
            out[1 + RunScreen.NAME] = row(text(Rez.Strings.StepsDone), RunScreen.WORDS, 0);
            return out;
        }
        var step = w.current() as Array;
        out[1 + RunScreen.NAME] = row(stepLine(w), RunScreen.BANDS[RunScreen.NAME] as Array, 0);
        out[1 + RunScreen.TIME] = row(target(step), RunScreen.WORDS, 0);
        out[1 + RunScreen.GAP] = row(leftText(step, w.left(seconds, metres)), RunScreen.BANDS[RunScreen.GAP] as Array, 0);
        var next = w.next();
        if (next != null) {
            out[1 + RunScreen.FOOT] = row(Lang.format(text(Rez.Strings.StepNext), [describe(next as Array)]),
                RunScreen.BANDS[RunScreen.FOOT] as Array, 1);
        }
        return out;
    }

    // Two lines for a shared layout and the one that stands alone: [first, second, alone].
    function shared(w as Workout, seconds as Number, metres as Float) as Array {
        if (w.over()) {
            var done = text(Rez.Strings.StepsDone);
            return [done, null, done];
        }
        var step = w.current() as Array;
        var aim = target(step);
        var first = aim.length() > 0 ? stepLine(w) + " · " + aim : stepLine(w);
        var second = leftText(step, w.left(seconds, metres));
        return [first, second, second];
    }

    function row(value as String, fonts as Array, role as Number) as Array {
        return [value, "", fonts, role, true];
    }

    function head(w as Workout, live as Number, paused as Boolean) as String {
        if (paused) { return text(Rez.Strings.Paused); }
        if (w.over() || live <= 0) { return ""; }
        var step = w.current() as Array;
        var metric = step[Workout.ST_METRIC];
        if (metric == Workout.WATTS) { return live + " W"; }
        if (metric == Workout.BEATS) { return live + " bpm"; }
        if (metric == Workout.PACE) { return Face.clock(live) + " /km"; }
        return "";
    }

    function stepLine(w as Workout) as String {
        return Lang.format(text(Rez.Strings.StepOf), [w.number(), w.total]);
    }

    // The target as the phone says it: the range with its unit, or the step's words when no
    // figure came with them.
    function target(step as Array) as String {
        var metric = step[Workout.ST_METRIC];
        var low = step[Workout.ST_LOW];
        var high = step[Workout.ST_HIGH];
        if (metric instanceof Number && (metric as Number) > 0 && low instanceof Number && high instanceof Number) {
            var unit = metric == Workout.WATTS ? " W" : (metric == Workout.BEATS ? " bpm" : " /km");
            var a = figure(metric as Number, low as Number);
            var b = figure(metric as Number, high as Number);
            return (low == high ? a : a + "-" + b) + unit;
        }
        if (step.size() > Workout.ST_WORDS && step[Workout.ST_WORDS] instanceof String) {
            return step[Workout.ST_WORDS] as String;
        }
        return "";
    }

    static function figure(metric as Number, value as Number) as String {
        return metric == Workout.PACE ? Face.clock(value) : value.toString();
    }

    // The step's length and target, for the line that names the next step.
    function describe(step as Array) as String {
        var aim = target(step);
        var size = Workout.length(step);
        var by = Workout.by(step);
        var span = by == Workout.BY_PRESS ? text(Rez.Strings.StepLap) : lengthText(by, size);
        return aim.length() > 0 ? span + " " + aim : span;
    }

    function lengthText(by as Number, size as Number) as String {
        if (by == Workout.BY_TIME) { return Face.clock(size); }
        if (size >= 1000) { return (size / 1000.0).format("%.1f") + " km"; }
        return size + " m";
    }

    // What is left of the step: the clock, the distance, or the press that ends it.
    function leftText(step as Array, left as Number) as String {
        if (left < 0) { return text(Rez.Strings.StepLap); }
        return Lang.format(text(Rez.Strings.StepLeft), [lengthText(Workout.by(step), left)]);
    }
}

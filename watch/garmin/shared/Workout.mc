import Toybox.Lang;

// A planned workout followed on the timer's clock. Pure: it takes the timer's time, the distance
// and the presses, and answers the step in hand, what is left, its target, the next step and
// whether a step changed, which is when a vibration is due.
//
// The steps are the entry's, as the phone sent them: a step is [kind, by, length, metric, low,
// high, words], a repeat is {"x" => count, "s" => steps}. Repeats are never unrolled: a place is
// a number counted over the whole, and a step is found by walking the items.
//   by      0 a time in seconds, 1 a distance in metres, 2 ends on a press of LAP
//   metric  0 none, 1 watts, 2 beats, 3 seconds a kilometre
//
// A timed step is measured on the timer's time, which stops in a pause, and a step that ends at
// 8:00 starts the next at 8:00 however late the field heard of it, so a gap that crosses several
// steps moves through all of them in one update.
class Workout {
    static const BY_TIME = 0;
    static const BY_DISTANCE = 1;
    static const BY_PRESS = 2;
    static const ST_BY = 1;
    static const ST_LENGTH = 2;
    static const ST_METRIC = 3;
    static const ST_LOW = 4;
    static const ST_HIGH = 5;
    static const ST_WORDS = 6;
    static const WATTS = 1;
    static const BEATS = 2;
    static const PACE = 3;

    var items as Array;
    // How many steps there are, repeats counted out.
    var total as Number = 0;
    // The place in hand, counted from 0. At `total` the workout is over.
    var place as Number = 0;
    // The timer's seconds and the metres at the start of the step in hand.
    var startTime as Number = 0;
    var startMetres as Float = 0.0;

    function initialize(steps as Array) {
        items = steps;
        for (var i = 0; i < items.size(); i++) { total += width(items[i]); }
    }

    static function width(item) as Number {
        if (item instanceof Dictionary) {
            var inner = (item as Dictionary)["s"];
            var count = (item as Dictionary)["x"];
            if (inner instanceof Array && count instanceof Number) { return (inner as Array).size() * (count as Number); }
            return 0;
        }
        return 1;
    }

    // The step at a place, or null past the end.
    function stepAt(at as Number) as Array or Null {
        if (at < 0) { return null; }
        var left = at;
        for (var i = 0; i < items.size(); i++) {
            var item = items[i];
            var size = width(item);
            if (left < size) {
                if (item instanceof Dictionary) {
                    var inner = (item as Dictionary)["s"] as Array;
                    return inner[left % inner.size()] as Array;
                }
                return item as Array;
            }
            left -= size;
        }
        return null;
    }

    function current() as Array or Null { return stepAt(place); }

    function next() as Array or Null { return stepAt(place + 1); }

    function over() as Boolean { return place >= total; }

    // The step in hand counted from 1, and 0 when none is: what the record field holds.
    function number() as Number { return over() ? 0 : place + 1; }

    // Starts the workout at the first step on the timer's seconds and the metres so far.
    function begin(seconds as Number, metres as Float) as Void {
        place = 0;
        startTime = seconds;
        startMetres = metres;
    }

    static function length(step as Array) as Number {
        var value = step[ST_LENGTH];
        return value instanceof Number ? value as Number : 0;
    }

    static function by(step as Array) as Number {
        var value = step[ST_BY];
        return value instanceof Number ? value as Number : BY_PRESS;
    }

    // Moves on through every step the timer and the distance have finished. True when the step
    // changed, which is one vibration however many steps it crossed. A press-ended step is left
    // alone, and a step of no length ends where it begins.
    function update(seconds as Number, metres as Float) as Boolean {
        var moved = false;
        while (!over()) {
            var step = current() as Array;
            var kind = by(step);
            var size = length(step);
            if (kind == BY_TIME && size > 0 && seconds - startTime >= size) {
                startTime += size;
                startMetres = metres;
            } else if (kind == BY_DISTANCE && size > 0 && metres - startMetres >= size) {
                startMetres += size;
                startTime = seconds;
            } else {
                break;
            }
            place++;
            moved = true;
        }
        return moved;
    }

    // LAP: ends a step that waits for it and nothing else, so an auto lap never skips a timed step.
    function press(seconds as Number, metres as Float) as Boolean {
        if (over() || by(current() as Array) != BY_PRESS) { return false; }
        return advance(seconds, metres);
    }

    // The menu's Skip: ends the step in hand whatever it waits for.
    function skip(seconds as Number, metres as Float) as Boolean {
        if (over()) { return false; }
        return advance(seconds, metres);
    }

    function advance(seconds as Number, metres as Float) as Boolean {
        place++;
        startTime = seconds;
        startMetres = metres;
        return true;
    }

    // The menu's Undo: the step before, begun again now. False at the first step.
    function undo(seconds as Number, metres as Float) as Boolean {
        if (place <= 0) { return false; }
        place--;
        startTime = seconds;
        startMetres = metres;
        return true;
    }

    // What is left of the step in hand: seconds for a timed one, metres for a distance, and -1
    // for a step that waits for a press.
    function left(seconds as Number, metres as Float) as Number {
        if (over()) { return -1; }
        var step = current() as Array;
        var kind = by(step);
        if (kind == BY_TIME) {
            var rest = length(step) - (seconds - startTime);
            return rest < 0 ? 0 : rest;
        }
        if (kind == BY_DISTANCE) {
            var more = length(step) - (metres - startMetres);
            return more < 0 ? 0 : more.toNumber();
        }
        return -1;
    }

    // Stored beside the entry's handle: the place and where it began.
    function keep() as Array { return [place, startTime, startMetres]; }

    // Takes a stored place back, whole or not at all.
    function restore(kept) as Boolean {
        if (!(kept instanceof Array) || (kept as Array).size() != 3) { return false; }
        var at = (kept as Array)[0];
        var time = (kept as Array)[1];
        var metres = (kept as Array)[2];
        if (!(at instanceof Number) || !(time instanceof Number) || !(metres instanceof Number || metres instanceof Float)
            || (at as Number) < 0 || (at as Number) > total) {
            return false;
        }
        place = at as Number;
        startTime = time as Number;
        startMetres = metres.toFloat();
        return true;
    }
}

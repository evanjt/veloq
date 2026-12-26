import Toybox.Lang;

// Laps pressed while the watch holds no plan, kept under the activity's start time so the phone
// can place them as sets later. With no lift to take them they wait here, and the activity file
// is the record.
class Loose {
    // Past this many the oldest are not kept: storage on the watch is small.
    const MAX_LAPS = 200;

    var started as Number = 0;
    var laps as Array = [];

    // Notes a lap at `now`, the activity having run `elapsed` seconds. False when it was not kept.
    function add(now as Number, elapsed as Number) as Boolean {
        if (laps.size() == 0) { started = now - elapsed; }
        if (laps.size() >= MAX_LAPS) { return false; }
        laps.add(now);
        return true;
    }

    function size() as Number { return laps.size(); }

    function clear() as Void {
        laps = [];
        started = 0;
    }

    // Lets go of the first `count` laps the phone holds, and of the activity's start when none are left.
    function drop(at as Number, count as Number) as Void {
        if (at != started || count <= 0) { return; }
        laps = count >= laps.size() ? [] : laps.slice(count, null);
        if (laps.size() == 0) { started = 0; }
    }

    // The message the phone reads the laps from.
    function wire() as Dictionary {
        return { "k" => "loose", "v" => 1, "at" => started, "laps" => laps };
    }

    function keep() as Dictionary {
        return { "at" => started, "laps" => laps };
    }

    function restore(kept) as Void {
        if (!(kept instanceof Dictionary)) { return; }
        var at = kept["at"];
        var list = kept["laps"];
        if (!(at instanceof Number) || !(list instanceof Array)) { return; }
        started = at;
        laps = list;
    }
}

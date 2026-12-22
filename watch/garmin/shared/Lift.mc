import Toybox.Lang;

// The workout and where the athlete is in it. Garmin's Strength activity uses LAP both to end a
// set and to start the next, and does not say which, so the watch keeps the place itself and
// moves on without waiting for the phone. Each step is an event for the phone, numbered from 1
// for each session.
class Lift {
    // A set as the plan carries it.
    enum {
        SET_EXERCISE,
        SET_SET,
        SET_NAME,
        SET_SIDE,
        SET_TARGET,
        SET_REST,
        SET_PLACE,
        SET_OF,
        SET_LAST
    }

    // An event as it waits for the phone.
    enum {
        EV_ID,
        EV_SEQ,
        EV_PLACE,
        EV_TIME,
        EV_EXERCISE,
        EV_SET,
        EV_MEANING,
        EV_HR,
        EV_COUNT
    }

    var id as String or Null = null;
    var rev as Number = 0;
    var sets as Array = [];
    // The set in hand, or the one the running rest leads to. Past the end once all are done.
    var index as Number = 0;
    var resting as Boolean = false;
    // Epoch seconds. An open rest ends at 0 and counts up.
    var restStart as Number = 0;
    var restEnd as Number = 0;
    // The place number of the latest plan or place taken from the phone.
    var place as Number = 0;
    // The last event number made for this session.
    var made as Number = 0;
    var stopped as Boolean = false;
    // Sets done this session by address, each with the reps corrected on the watch or -1.
    var done as Dictionary = {};

    var mPartsId as String or Null = null;
    var mPartsRev as Number = 0;
    var mParts as Array = [];

    function hasPlan() as Boolean { return id != null && sets.size() > 0; }

    function finished() as Boolean { return hasPlan() && index >= sets.size(); }

    function current() as Array or Null {
        return index < sets.size() ? sets[index] as Array : null;
    }

    function doneCount() as Number { return done.size(); }

    function total() as Number { return done.size() + sets.size() - index; }

    function repsDone(at as Number) as Number {
        var reps = done.get(key(sets[at] as Array));
        return reps == null ? -1 : reps as Number;
    }

    function restLeft(now as Number) as Number {
        if (!resting || restEnd == 0 || restEnd <= now) { return 0; }
        return restEnd - now;
    }

    function restSoFar(now as Number) as Number {
        return resting && now > restStart ? now - restStart : 0;
    }

    // One step on, as LAP or a skip makes it. Null when the workout is done.
    function forward(now as Number, hr as Number) as Array or Null {
        var set = current();
        if (set == null) { return null; }
        if (resting) {
            resting = false;
            return event(set, "start", now, hr, null);
        }
        done.put(key(set), -1);
        index++;
        if (index < sets.size()) {
            resting = true;
            restStart = now;
            var rest = set[SET_REST] as Number;
            restEnd = rest > 0 ? now + rest : 0;
        }
        return event(set, "end", now, hr, null);
    }

    // Takes back the step before. Null when there is none in this plan.
    function back(now as Number) as Array or Null {
        if (resting || index >= sets.size()) {
            if (index == 0) { return null; }
            resting = false;
            index--;
            var set = sets[index] as Array;
            done.remove(key(set));
            return event(set, "undoEnd", now, 0, null);
        }
        if (index == 0) { return null; }
        resting = true;
        if (restStart == 0) { restStart = now; }
        return event(sets[index] as Array, "undoStart", now, 0, null);
    }

    // The reps of the set done last.
    function reps(count as Number, now as Number) as Array or Null {
        if (index == 0 || sets.size() == 0) { return null; }
        var set = sets[index - 1] as Array;
        done.put(key(set), count);
        return event(set, "reps", now, 0, count);
    }

    function stop(now as Number) as Array or Null {
        if (stopped || !hasPlan()) { return null; }
        stopped = true;
        var at = index < sets.size() ? index : sets.size() - 1;
        return event(sets[at] as Array, "stop", now, 0, null);
    }

    // Takes back the number of an event that could not be queued.
    function unmake() as Void { made--; }

    // One part of a plan. True once a whole plan is in and in use.
    function takePlan(message as Dictionary) as Boolean {
        var planId = message["id"];
        var planRev = whole(message["rev"]);
        var part = whole(message["part"]);
        var parts = whole(message["parts"]);
        var planSets = message["sets"];
        if (!(planId instanceof String) || !(planSets instanceof Array) || parts < 1 || part >= parts) {
            return false;
        }
        var same = planId.equals(id);
        if (same && planRev <= rev) { return false; }
        if (!planId.equals(mPartsId) || planRev != mPartsRev || mParts.size() != parts) {
            if (planId.equals(mPartsId) && planRev < mPartsRev) { return false; }
            mPartsId = planId;
            mPartsRev = planRev;
            mParts = new [parts];
        }
        mParts[part] = planSets;
        var all = [];
        for (var i = 0; i < parts; i++) {
            if (mParts[i] == null) { return false; }
            all.addAll(mParts[i] as Array);
        }
        mParts = [];
        mPartsId = null;
        if (same) {
            for (var i = 0; i < all.size(); i++) { done.remove(key(all[i] as Array)); }
        } else {
            id = planId;
            made = 0;
            done = {};
            stopped = false;
            resting = false;
            restStart = 0;
            restEnd = 0;
            place = 0;
        }
        rev = planRev;
        sets = all;
        index = 0;
        took(message);
        return true;
    }

    // Where the phone says the session is. True when it moved the watch.
    function takePlace(message as Dictionary) as Boolean {
        var placeId = message["id"];
        if (!(placeId instanceof String) || !placeId.equals(id) || whole(message["rev"]) != rev) {
            return false;
        }
        var at = sets.size();
        if (message["e"] != null) {
            var exercise = whole(message["e"]);
            var set = whole(message["s"]);
            for (var i = 0; i < sets.size(); i++) {
                var row = sets[i] as Array;
                if (row[SET_EXERCISE] == exercise && row[SET_SET] == set) {
                    at = i;
                    break;
                }
            }
        }
        for (var i = 0; i < sets.size(); i++) {
            var address = key(sets[i] as Array);
            if (i >= at) {
                done.remove(address);
            } else if (!done.hasKey(address)) {
                done.put(address, -1);
            }
        }
        index = at;
        resting = whole(message["rest"]) == 1 && at < sets.size();
        if (resting) {
            restStart = whole(message["rs"]);
            var secs = whole(message["r"]);
            restEnd = secs > 0 ? restStart + secs : 0;
        }
        took(message);
        return true;
    }

    // The engine's last applied event and place number, which a plan and a place both carry.
    function took(message as Dictionary) as Void {
        var p = whole(message["p"]);
        if (p > place) { place = p; }
        var q = whole(message["q"]);
        if (q > made) { made = q; }
    }

    function keep() as Dictionary {
        return { "id" => id, "rev" => rev, "sets" => sets, "i" => index, "r" => resting,
            "rs" => restStart, "re" => restEnd, "p" => place, "q" => made, "x" => stopped,
            "d" => done };
    }

    function restore(kept as Dictionary) as Void {
        if (!(kept["id"] instanceof String) || !(kept["sets"] instanceof Array)) { return; }
        id = kept["id"] as String;
        rev = whole(kept["rev"]);
        sets = kept["sets"] as Array;
        index = whole(kept["i"]);
        resting = kept["r"] == true;
        restStart = whole(kept["rs"]);
        restEnd = whole(kept["re"]);
        place = whole(kept["p"]);
        made = whole(kept["q"]);
        stopped = kept["x"] == true;
        done = kept["d"] instanceof Dictionary ? kept["d"] as Dictionary : {};
    }

    function event(set as Array, meaning as String, now as Number, hr as Number,
            count as Number or Null) as Array {
        made++;
        return [id, made, place, now, set[SET_EXERCISE], set[SET_SET], meaning, hr, count];
    }

    static function key(set as Array) as Number {
        return whole(set[SET_EXERCISE]) * 1000 + whole(set[SET_SET]);
    }

    // A number from the phone, which may come as any numeric type, or 0.
    static function whole(value) as Number {
        if (value instanceof Number) { return value; }
        if (value instanceof Long || value instanceof Float || value instanceof Double) {
            return value.toNumber();
        }
        return 0;
    }
}

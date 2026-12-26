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
        SET_LAST,
        SET_WEIGHTS,
        SET_COUNT,
        SET_TIMED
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
        EV_COUNT,
        EV_WEIGHT
    }

    // What the screen is for, by the activity it runs in.
    enum {
        ROLE_LIFT,
        ROLE_SECTIONS,
        ROLE_NONE
    }

    // The role a sport and sub sport give. Training, fitness equipment, generic, HIIT and a
    // profile not yet known are the lift's; running and cycling are the sections'; any other sport has
    // neither. The numbers are the FIT sport numbers for generic (0), fitness equipment (4),
    // running (1), cycling (2), training (10) and HIIT (62).
    static function role(sport as Number or Null, subSport as Number or Null) as Number {
        if (sport == null || sport == 0 || sport == 4 || sport == 10 || sport == 62) { return ROLE_LIFT; }
        return (sport == 1 || sport == 2) ? ROLE_SECTIONS : ROLE_NONE;
    }

    // The word the hello carries for a role.
    static function roleName(role as Number) as String {
        if (role == ROLE_SECTIONS) { return "sections"; }
        return role == ROLE_NONE ? "none" : "lift";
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
    // Epoch seconds the watch took this lift's first plan, or 0 for a lift stored before it was kept.
    var began as Number = 0;
    // Sets done this session by address, each with the reps corrected on the watch or -1.
    var done as Dictionary = {};
    // The weight corrected on the watch for a set done, by address, in the plan's unit.
    var weights as Dictionary = {};
    // How many sets the phone says are done outside the plan held: those before its first set.
    var before as Number = 0;

    // The events made this session that the phone has not acknowledged, in order. A plan or a place
    // that arrives behind them is laid under them again, so a press is never taken back.
    var log as Array = [];

    var mPartsId as String or Null = null;
    var mPartsRev as Number = 0;
    var mParts as Array = [];

    function hasPlan() as Boolean { return id != null && sets.size() > 0; }

    // A lift is held that has no set at all, as one started with nothing in it. The watch may
    // let it go, since there is nothing in it to lose.
    function empty() as Boolean { return id != null && sets.size() == 0 && done.size() == 0; }

    // Lets go of the lift when it is empty, and of nothing else. True when it did.
    function dropEmpty() as Boolean {
        if (!empty()) { return false; }
        drop();
        return true;
    }

    // A lift is held and not stopped, whether or not it has sets left to do. A lift started empty
    // and one whose sets are all done are both live, and the timer, the heart rate and the start
    // list follow this and not the sets.
    function live() as Boolean { return id != null && !stopped; }

    function finished() as Boolean { return live() && index >= sets.size(); }

    function current() as Array or Null {
        return index < sets.size() ? sets[index] as Array : null;
    }

    // The sets done before the plan plus those of the plan done on the watch. A set an earlier plan
    // of the lift held and this one leaves out is in `before`, and counted once.
    function doneCount() as Number {
        var inside = 0;
        for (var i = 0; i < sets.size(); i++) {
            if (done.hasKey(key(sets[i] as Array))) { inside++; }
        }
        return before + inside;
    }

    function total() as Number { return before + sets.size(); }

    // How many exercises the plan holds, which decides whether a count of sets adds to the set line.
    function exercises() as Number {
        var seen = {};
        for (var i = 0; i < sets.size(); i++) { seen.put((sets[i] as Array)[SET_EXERCISE], true); }
        return seen.size();
    }

    function inPlan(at as Number) as Boolean { return at >= 0 && at < sets.size(); }

    function repsDone(at as Number) as Number {
        return inPlan(at) ? repsOf(sets[at] as Array) : -1;
    }

    // The reps corrected on the watch for a set, or -1.
    function repsOf(set as Array) as Number {
        var reps = done.get(key(set));
        return reps == null ? -1 : reps as Number;
    }

    // The weights the plan offers for the set at `at`, or null when it carries none.
    function weightChoices(at as Number) as Array or Null {
        return inPlan(at) ? choicesOf(sets[at] as Array) : null;
    }

    // What a set asks for as a number, its reps or a hold's seconds, or 0 when it names neither.
    static function countOf(set as Array) as Number {
        return set.size() > SET_COUNT ? whole(set[SET_COUNT]) : 0;
    }

    // Whether the set's count is seconds, as a hold's is.
    static function timedOf(set as Array) as Boolean {
        return set.size() > SET_TIMED && whole(set[SET_TIMED]) == 1;
    }

    static function choicesOf(set as Array) as Array or Null {
        if (set.size() <= SET_WEIGHTS || !(set[SET_WEIGHTS] instanceof Array)) { return null; }
        var choices = set[SET_WEIGHTS] as Array;
        return choices.size() > 0 ? choices : null;
    }

    // The weight corrected for the set at `at`, or null when none was.
    function weightDone(at as Number) {
        return inPlan(at) ? weightOf(sets[at] as Array) : null;
    }

    // The weight corrected on the watch for a set, or null when none was.
    function weightOf(set as Array) {
        return weights.get(key(set));
    }

    // The set done last, the one a correction names, or null when none is.
    function lastSet() as Array or Null {
        return index > 0 && index <= sets.size() ? sets[index - 1] as Array : null;
    }

    // A correction names the set its menu opened on, and counts only while that set is still the
    // one done last. A place or a plan taken meanwhile moves the last set, and then nothing counts.
    function isLast(set as Array or Null) as Boolean {
        var last = lastSet();
        return set != null && last != null && key(set as Array) == key(last as Array);
    }

    // The unit a target names, its last word, such as "kg" for "8 × 31 kg".
    static function unitOf(target as String) as String {
        var chars = target.toCharArray();
        for (var i = chars.size() - 1; i >= 0; i--) {
            if (chars[i] == ' ') { return target.substring(i + 1, target.length()) as String; }
        }
        return "";
    }

    // A weight as the menu writes it: whole when it is whole, else to two decimals.
    static function weightText(weight) as String {
        var whole = weight.toNumber();
        if (weight.toFloat() == whole.toFloat()) { return whole.toString(); }
        var text = weight.toFloat().format("%.2f");
        if (text.substring(text.length() - 1, text.length()).equals("0")) {
            text = text.substring(0, text.length() - 1) as String;
        }
        return text;
    }

    function restLeft(now as Number) as Number {
        if (!resting || restEnd == 0 || restEnd <= now) { return 0; }
        return restEnd - now;
    }

    // Seconds a timed rest has run past its end, so the clock keeps counting as the phone's does.
    function restOver(now as Number) as Number {
        return resting && restEnd > 0 && now > restEnd ? now - restEnd : 0;
    }

    function restSoFar(now as Number) as Number {
        return resting && now > restStart ? now - restStart : 0;
    }

    // One step on, as LAP or a skip makes it. Null when the workout is done.
    function forward(now as Number, hr as Number) as Array or Null {
        var set = current();
        if (set == null || stopped) { return null; }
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
        if (stopped) { return null; }
        if (resting || index >= sets.size()) {
            if (index == 0) { return null; }
            resting = false;
            index--;
            var set = sets[index] as Array;
            done.remove(key(set));
            weights.remove(key(set));
            return event(set, "undoEnd", now, 0, null);
        }
        if (index == 0) { return null; }
        resting = true;
        if (restStart == 0) { restStart = now; }
        return event(sets[index] as Array, "undoStart", now, 0, null);
    }

    // The reps of the set named, which counts only while it is the set done last.
    // A count below one is not recorded, as the engine records none, so it is not shown either.
    function reps(count as Number, now as Number, set as Array or Null) as Array or Null {
        if (stopped || count < 1 || !isLast(set)) { return null; }
        done.put(key(set as Array), count);
        return event(set as Array, "reps", now, 0, count);
    }

    // The weight of the set named, one of its choices, while it is the set done last.
    function weight(value, now as Number, set as Array or Null) as Array or Null {
        if (stopped || !isLast(set) || choicesOf(set as Array) == null) { return null; }
        weights.put(key(set as Array), value);
        var sent = event(set as Array, "weight", now, 0, null);
        sent[EV_WEIGHT] = value;
        return sent;
    }

    function stop(now as Number) as Array or Null {
        if (!live()) { return null; }
        stopped = true;
        return event(placed(), "stop", now, 0, null);
    }

    // The activity ended where nothing is sent back: mark the lift stopped without numbering an event,
    // so a resume from the phone by place alone is still taken. The next start drops it.
    function settle() as Void {
        if (live()) { stopped = true; }
    }

    // The timer stopped or started again while the field still runs. Neither ends the lift.
    function pause(now as Number) as Array or Null { return timer("pause", now); }

    function resume(now as Number) as Array or Null { return timer("resume", now); }

    function timer(word as String, now as Number) as Array or Null {
        if (!live()) { return null; }
        return event(placed(), word, now, 0, null);
    }

    // The set a timer event names: the one in hand, else the last, else none when the plan holds no
    // sets, which the phone reads as exercise 0 and set 0.
    function placed() as Array or Null {
        if (sets.size() == 0) { return null; }
        return sets[index < sets.size() ? index : sets.size() - 1] as Array;
    }

    // True for a message of a later version than this field reads. The phone is told to update the
    // field, and the field says the phone is newer.
    static function later(data as Dictionary) as Boolean {
        return whole(data["v"]) > 1;
    }

    // The hello the phone hears: the version, what the field can do, and the session and plan revision when a plan is held.
    function hello(app as String) as Dictionary {
        var message = { "k" => "hello", "v" => 1, "app" => app, "can" => ["lift"] };
        if (live()) {
            message["id"] = id;
            message["rev"] = rev;
        }
        return message;
    }

    // Takes back the number of an event that could not be queued.
    function unmake() as Void {
        made--;
        if (log.size() > 0) { log = log.slice(0, log.size() - 1); }
    }

    // The phone holds every event of the session up to `seq`, so they need no laying again.
    function acknowledge(seq as Number) as Void {
        var kept = [];
        for (var i = 0; i < log.size(); i++) {
            if ((log[i] as Array)[EV_SEQ] > seq) { kept.add(log[i]); }
        }
        log = kept;
    }

    // Whether the watch holds the plan, at that revision, that a message names.
    function holds(message as Dictionary) as Boolean {
        var named = message["id"];
        return named instanceof String && named.equals(id) && whole(message["rev"]) == rev;
    }

    // Takes up the presses of the session, as a kept lift and a plan or place meet them. They work
    // by set key, so a plan that moved the sets does not misplace one. The set in hand ends as the
    // next undone set after the last press.
    function replay(events as Array) as Void {
        var mine = [];
        for (var i = 0; i < events.size(); i++) {
            var event = events[i] as Array;
            if (id != null && id.equals(event[EV_ID])) { mine.add(event); }
        }
        log = mine;
        lay(mine);
    }

    // Lays the unacknowledged presses beyond `q`, the last the phone's own place has heard.
    function layAfter(q as Number) as Void {
        var beyond = [];
        for (var i = 0; i < log.size(); i++) {
            if ((log[i] as Array)[EV_SEQ] > q) { beyond.add(log[i]); }
        }
        lay(beyond);
    }

    function lay(events as Array) as Void {
        for (var i = 0; i < events.size(); i++) {
            var event = events[i] as Array;
            var meaning = event[EV_MEANING];
            var at = find(whole(event[EV_EXERCISE]), whole(event[EV_SET]));
            if (at < 0) { continue; }
            var address = key(sets[at] as Array);
            var time = whole(event[EV_TIME]);
            if ("end".equals(meaning)) {
                if (!done.hasKey(address)) { done.put(address, -1); }
                var next = at + 1;
                while (next < sets.size() && done.hasKey(key(sets[next] as Array))) { next++; }
                index = next;
                resting = next < sets.size();
                if (resting) {
                    restStart = time;
                    var rest = whole((sets[at] as Array)[SET_REST]);
                    restEnd = rest > 0 ? time + rest : 0;
                }
            } else if ("start".equals(meaning)) {
                index = at;
                resting = false;
            } else if ("undoEnd".equals(meaning)) {
                done.remove(address);
                weights.remove(address);
                index = at;
                resting = false;
            } else if ("undoStart".equals(meaning)) {
                index = at;
                resting = true;
                if (restStart == 0) { restStart = time; }
            } else if ("reps".equals(meaning) && event[EV_COUNT] != null) {
                done.put(address, whole(event[EV_COUNT]));
            } else if ("weight".equals(meaning) && event.size() > EV_WEIGHT && event[EV_WEIGHT] != null) {
                weights.put(address, event[EV_WEIGHT]);
            }
        }
    }

    // The place of a set in the plan by exercise and set number, or -1.
    function find(exercise as Number, set as Number) as Number {
        for (var i = 0; i < sets.size(); i++) {
            var row = sets[i] as Array;
            if (whole(row[SET_EXERCISE]) == exercise && whole(row[SET_SET]) == set) { return i; }
        }
        return -1;
    }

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
            for (var i = 0; i < all.size(); i++) {
                done.remove(key(all[i] as Array));
                weights.remove(key(all[i] as Array));
            }
        } else {
            id = planId;
            made = 0;
            done = {};
            weights = {};
            stopped = false;
            resting = false;
            restStart = 0;
            restEnd = 0;
            place = 0;
            log = [];
        }
        rev = planRev;
        sets = all;
        before = whole(message["done"]);
        index = 0;
        resting = false;
        took(message);
        layAfter(whole(message["q"]));
        return true;
    }

    // Where the phone says the session is. True when it moved the watch.
    function takePlace(message as Dictionary) as Boolean {
        var placeId = message["id"];
        if (!(placeId instanceof String) || !placeId.equals(id) || whole(message["rev"]) != rev) {
            return false;
        }
        // A place older than what the watch holds is a join answering before the presses made in
        // between were heard: a lower place number, or the same one that has not heard them all.
        var p = whole(message["p"]);
        if (p < place || (p == place && whole(message["q"]) < made)) { return false; }
        // A lift the phone carried on after a stop runs again, once the phone has heard the stop
        // and so the field's own is no longer waiting. A place that does not say so leaves it.
        if (stopped) {
            if (whole(message["run"]) != 1 || whole(message["q"]) < made) { return false; }
            stopped = false;
        }
        var at = sets.size();
        if (message["e"] != null) {
            var exercise = whole(message["e"]);
            var set = whole(message["s"]);
            at = -1;
            for (var i = 0; i < sets.size(); i++) {
                var row = sets[i] as Array;
                if (row[SET_EXERCISE] == exercise && row[SET_SET] == set) {
                    at = i;
                    break;
                }
            }
            // A set the plan does not hold is no place to follow, and is not the end.
            if (at < 0) { return false; }
        }
        for (var i = 0; i < sets.size(); i++) {
            var address = key(sets[i] as Array);
            if (i >= at) {
                done.remove(address);
                weights.remove(address);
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
        // Presses made after the last the phone heard stand on top of where it says the session is.
        layAfter(whole(message["q"]));
        return true;
    }

    // The engine's last applied event and place number, which a plan and a place both carry.
    function took(message as Dictionary) as Void {
        var p = whole(message["p"]);
        if (p > place) { place = p; }
        var q = whole(message["q"]);
        if (q > made) { made = q; }
    }

    // The phone says the lift `message` names was finished or discarded there. The lift held is
    // let go when it is that one, and an `over` for another session changes nothing. True when
    // the lift was let go.
    function takeOver(message as Dictionary) as Boolean {
        var overId = message["id"];
        if (!(overId instanceof String) || id == null || !overId.equals(id)) { return false; }
        drop();
        return true;
    }

    // Lets go of the lift held, as when the phone says none is live. The phone can still resume
    // it, and it then comes back as a new plan.
    function drop() as Void {
        id = null;
        rev = 0;
        sets = [];
        index = 0;
        resting = false;
        restStart = 0;
        restEnd = 0;
        place = 0;
        made = 0;
        stopped = false;
        began = 0;
        done = {};
        weights = {};
        before = 0;
        mPartsId = null;
        mPartsRev = 0;
        mParts = [];
        log = [];
    }

    // Raises the last event number made, so a resumed lift never reuses a number still waiting.
    function reach(seq as Number) as Void {
        if (seq > made) { made = seq; }
    }

    function keep() as Dictionary {
        return { "id" => id, "rev" => rev, "sets" => sets, "i" => index, "r" => resting,
            "rs" => restStart, "re" => restEnd, "p" => place, "q" => made, "x" => stopped,
            "d" => done, "w" => weights, "b" => began, "n" => before };
    }

    // Takes up the lift a closed field kept, letting go of one with nothing in it. True when it did,
    // so the caller stores the release.
    function reopen(kept as Dictionary) as Boolean {
        restore(kept);
        return dropEmpty();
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
        began = whole(kept["b"]);
        before = whole(kept["n"]);
        done = kept["d"] instanceof Dictionary ? kept["d"] as Dictionary : {};
        weights = kept["w"] instanceof Dictionary ? kept["w"] as Dictionary : {};
        // A lift that was stopped belongs to a finished activity, so a new one starts with none.
        if (stopped) { drop(); }
    }

    function event(set as Array or Null, meaning as String, now as Number, hr as Number,
            count as Number or Null) as Array {
        made++;
        var exercise = set == null ? 0 : set[SET_EXERCISE];
        var number = set == null ? 0 : set[SET_SET];
        var built = [id, made, place, now, exercise, number, meaning, hr, count, null];
        log.add(built);
        return built;
    }

    // Whether the set carries a last-time line: the plan sends an empty string for none.
    static function hasLast(set as Array) as Boolean {
        var last = set[SET_LAST];
        return last instanceof String && !last.equals("");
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

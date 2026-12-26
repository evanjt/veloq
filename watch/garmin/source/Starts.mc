import Toybox.Lang;
import Toybox.WatchUi;

// What the phone offers to start while no lift is live, and the choice sent back.
class Starts {
    // Each entry is [kind, id, name, detail, counts]. The phone's counts are the numbers the detail
    // is made of, an exercise count then a set count for a workout and a count of times for an
    // activity, so the field words them in its own language. A phone that sends none leaves the
    // phone's own detail text standing.
    enum {
        START_KIND,
        START_ID,
        START_NAME,
        START_DETAIL,
        START_COUNTS
    }

    // A choice is sent again this often, until a plan arrives or the limit passes.
    const RESEND_SECONDS = 5;
    const GIVE_UP_SECONDS = 30;

    var entries as Array = [];
    var mPending as Dictionary or Null = null;
    var mChosenAt as Number = 0;
    var mSentAt as Number or Null = null;

    // The phone's list. The phone sends one only when no lift is live, so it is taken whatever
    // lift the watch still holds. A list that holds nothing usable empties it. True when the
    // list changed.
    function take(message as Dictionary) as Boolean {
        var wire = message["entries"];
        if (!(wire instanceof Array)) { return false; }
        var kept = [];
        for (var i = 0; i < wire.size(); i++) {
            var entry = wire[i];
            if (entry instanceof Array && entry.size() >= 4 && entry[START_KIND] instanceof String
                    && entry[START_ID] instanceof String && entry[START_NAME] instanceof String) {
                kept.add([entry[START_KIND], entry[START_ID], entry[START_NAME],
                    entry[START_DETAIL] instanceof String ? entry[START_DETAIL] : "",
                    countsOf(entry)]);
            }
        }
        entries = kept;
        // A list that still offers the choice leaves it standing and due again, since the phone's
        // join sends the list before it hears the choice. One without it answers a choice the
        // phone could not start.
        if (!offers(kept)) {
            mPending = null;
        } else {
            mSentAt = null;
        }
        return true;
    }

    // The numbers an entry carries after its four elements, none when one is not a whole number.
    function countsOf(entry as Array) as Array {
        var counts = [];
        for (var i = START_COUNTS; i < entry.size(); i++) {
            var count = entry[i];
            if (!(count instanceof Number) || count < 0) { return []; }
            counts.add(count);
        }
        return counts;
    }

    // The line an entry is listed under: a blank lift is named in the field's own language, any
    // other by the phone, whose names are the athlete's own.
    static function nameOf(entry as Array) as String {
        if ((entry[START_KIND] as String).equals("blank")) {
            return WatchUi.loadResource(Rez.Strings.StartEmpty) as String;
        }
        return entry[START_NAME] as String;
    }

    // The line under an entry's name, worded from its counts in the field's own language with a
    // singular where the count is one. With no counts it is the phone's own text.
    static function detailOf(entry as Array) as String {
        var counts = entry[START_COUNTS] as Array;
        var kind = entry[START_KIND] as String;
        if (kind.equals("workout") && counts.size() == 2) {
            return countText(counts[0], Rez.Strings.ExercisesOne, Rez.Strings.ExercisesMany) + ", " +
                countText(counts[1], Rez.Strings.SetsOne, Rez.Strings.SetsMany);
        }
        if (kind.equals("activity") && counts.size() == 1) {
            return countText(counts[0], Rez.Strings.TimesOne, Rez.Strings.TimesMany);
        }
        // One count: 0 for an entry of today, 1 for one on any day of the week.
        if (kind.equals("planned") && counts.size() == 1) {
            return WatchUi.loadResource(counts[0] == 0 ? Rez.Strings.StartToday : Rez.Strings.StartAnyDay) as String;
        }
        return entry[START_DETAIL] as String;
    }

    static function countText(count as Number, one as ResourceId, many as ResourceId) as String {
        return Lang.format(WatchUi.loadResource(count == 1 ? one : many) as String, [count]);
    }

    // True when `list` holds the entry the pending choice names.
    function offers(list as Array) as Boolean {
        var pending = mPending;
        if (pending == null) { return false; }
        for (var i = 0; i < list.size(); i++) {
            var entry = list[i] as Array;
            if (entry[START_KIND].equals(pending["c"]) && entry[START_ID].equals(pending["i"])) {
                return true;
            }
        }
        return false;
    }

    function clear() as Void {
        entries = [];
        mPending = null;
    }

    // Keeps entry `at` as the choice, to be sent until the phone answers it.
    function choose(at as Number, now as Number) as Void {
        mPending = begin(at);
        mChosenAt = now;
        mSentAt = null;
    }

    // The choice, when it is due to go: never sent, or sent RESEND_SECONDS ago, and not given up.
    function due(now as Number) as Dictionary or Null {
        if (mPending == null || now - mChosenAt >= GIVE_UP_SECONDS) { return null; }
        var sent = mSentAt;
        if (sent != null && now - (sent as Number) < RESEND_SECONDS) { return null; }
        mSentAt = now;
        return mPending;
    }

    function starting(now as Number) as Boolean {
        return mPending != null && now - mChosenAt < GIVE_UP_SECONDS;
    }

    function unanswered(now as Number) as Boolean {
        return mPending != null && now - mChosenAt >= GIVE_UP_SECONDS;
    }

    // The message that starts entry `at`, or null when there is none.
    function begin(at as Number) as Dictionary or Null {
        if (at < 0 || at >= entries.size()) { return null; }
        var entry = entries[at] as Array;
        return { "k" => "begin", "v" => 1, "c" => entry[START_KIND], "i" => entry[START_ID] };
    }
}

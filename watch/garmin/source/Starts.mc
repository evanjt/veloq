import Toybox.Lang;

// What the phone offers to start while no lift is live, and the choice sent back.
class Starts {
    // Each entry is [kind, id, name, detail].
    enum {
        START_KIND,
        START_ID,
        START_NAME,
        START_DETAIL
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
                    entry[START_DETAIL] instanceof String ? entry[START_DETAIL] : ""]);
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

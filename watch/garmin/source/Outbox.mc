import Toybox.Lang;

// Events waiting for the phone. A send that Bluetooth accepts can still be lost when the phone
// app is closed, so an event leaves only when the phone names it. The phone takes events in order
// and names the last it holds, so a resend starts again from the oldest.
class Outbox {
    static const RESEND_MS = 5000;
    // The longest wait between sends of an event the phone has not answered, so a phone that is
    // gone for a whole activity is not sent the same stop every few seconds.
    static const RESEND_MAX_MS = 60000;
    // A lift of 30 sets makes about 60 events. Past this the phone has been away so long that
    // the saved file is what fills the gap.
    static const LIMIT = 120;
    // Room kept past the presses for the timer's words, so a full outbox still takes a pause and a
    // resume. The stop is never refused.
    static const TIMER_RESERVE = 20;

    var items as Array = [];
    // When each was last sent, null for not yet.
    var sentAt as Array = [];
    // When the oldest was first sent, which says how long the phone has been silent.
    var firstSentAt as Number or Null = null;
    // The wait before the oldest is sent again. It doubles each time the phone says nothing and
    // starts again at the first word from it.
    var gapMs as Number = RESEND_MS;

    function size() as Number { return items.size(); }

    // Whether a press of the athlete's has room, which the field asks before it moves the place.
    function roomForPress() as Boolean { return items.size() < LIMIT - TIMER_RESERVE; }

    function add(event as Array) as Boolean {
        var meaning = event[Lift.EV_MEANING];
        if ("stop".equals(meaning)) {
            // The end of the session is the one word that is always kept.
        } else if ("pause".equals(meaning) || "resume".equals(meaning)) {
            if (items.size() >= LIMIT) { return false; }
        } else if (!roomForPress()) {
            return false;
        }
        items.add(event);
        sentAt.add(null);
        return true;
    }

    // The next event to send, or null.
    function next(now as Number) as Array or Null {
        if (items.size() == 0) { return null; }
        if (sentAt[0] != null && now - (sentAt[0] as Number) >= gapMs) {
            for (var i = 0; i < sentAt.size(); i++) { sentAt[i] = null; }
            gapMs = gapMs * 2 > RESEND_MAX_MS ? RESEND_MAX_MS : gapMs * 2;
        }
        for (var i = 0; i < items.size(); i++) {
            if (sentAt[i] == null) {
                sentAt[i] = now;
                if (firstSentAt == null) { firstSentAt = now; }
                return items[i] as Array;
            }
        }
        return null;
    }

    // The phone said something, so the wait between sends starts again.
    function heard() as Void { gapMs = RESEND_MS; }

    // The highest event number still waiting for the session, 0 when none is.
    function highest(id as String) as Number {
        var top = 0;
        for (var i = 0; i < items.size(); i++) {
            var event = items[i] as Array;
            if (id.equals(event[Lift.EV_ID]) && (event[Lift.EV_SEQ] as Number) > top) {
                top = event[Lift.EV_SEQ] as Number;
            }
        }
        return top;
    }

    // A stop of the session is still waiting for the phone, so the lift is over here whatever a
    // plan for it says.
    function stops(id as String) as Boolean {
        for (var i = 0; i < items.size(); i++) {
            var event = items[i] as Array;
            if (id.equals(event[Lift.EV_ID]) && "stop".equals(event[Lift.EV_MEANING])) { return true; }
        }
        return false;
    }

    // The events waiting for the session, in the order made.
    function eventsOf(id as String) as Array {
        var found = [];
        for (var i = 0; i < items.size(); i++) {
            var event = items[i] as Array;
            if (id.equals(event[Lift.EV_ID])) { found.add(event); }
        }
        return found;
    }

    // Every event of the session up to `seq` is in hand.
    function ack(id as String, seq as Number) as Void {
        var keptItems = [];
        var keptSent = [];
        for (var i = 0; i < items.size(); i++) {
            var event = items[i] as Array;
            if (!id.equals(event[Lift.EV_ID]) || (event[Lift.EV_SEQ] as Number) > seq) {
                keptItems.add(event);
                keptSent.add(sentAt[i]);
            }
        }
        if (keptItems.size() != items.size()) { firstSentAt = null; }
        gapMs = RESEND_MS;
        items = keptItems;
        sentAt = keptSent;
    }

    // How long the oldest event has waited since it was first sent, 0 when none is out.
    function waited(now as Number) as Number {
        return items.size() == 0 || firstSentAt == null ? 0 : now - (firstSentAt as Number);
    }

    function keep() as Array { return items; }

    function restore(kept) as Void {
        if (!(kept instanceof Array)) { return; }
        items = kept as Array;
        sentAt = new [items.size()];
    }

    // The event as it crosses the link.
    static function message(event as Array) as Dictionary {
        var out = { "k" => "ev", "v" => 1, "id" => event[Lift.EV_ID], "q" => event[Lift.EV_SEQ],
            "p" => event[Lift.EV_PLACE], "t" => event[Lift.EV_TIME], "e" => event[Lift.EV_EXERCISE],
            "s" => event[Lift.EV_SET], "m" => event[Lift.EV_MEANING], "hr" => event[Lift.EV_HR] };
        if (event[Lift.EV_COUNT] != null) { out["n"] = event[Lift.EV_COUNT]; }
        if (event.size() > Lift.EV_WEIGHT && event[Lift.EV_WEIGHT] != null) { out["w"] = event[Lift.EV_WEIGHT]; }
        return out;
    }
}

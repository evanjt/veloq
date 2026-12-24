import Toybox.Lang;

// Events waiting for the phone. A send that Bluetooth accepts can still be lost when the phone
// app is closed, so an event leaves only when the phone names it. The phone takes events in order
// and names the last it holds, so a resend starts again from the oldest.
class Outbox {
    static const RESEND_MS = 5000;
    // A lift of 30 sets makes about 60 events. Past this the phone has been away so long that
    // the saved file is what fills the gap.
    static const LIMIT = 120;

    var items as Array = [];
    // When each was last sent, null for not yet.
    var sentAt as Array = [];
    // When the oldest was first sent, which says how long the phone has been silent.
    var firstSentAt as Number or Null = null;

    function size() as Number { return items.size(); }

    function add(event as Array) as Boolean {
        if (items.size() >= LIMIT) { return false; }
        items.add(event);
        sentAt.add(null);
        return true;
    }

    // The next event to send, or null.
    function next(now as Number) as Array or Null {
        if (items.size() == 0) { return null; }
        if (sentAt[0] != null && now - (sentAt[0] as Number) >= RESEND_MS) {
            for (var i = 0; i < sentAt.size(); i++) { sentAt[i] = null; }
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

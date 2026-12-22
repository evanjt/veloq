import Toybox.Lang;

// Which sets the list shows. The list is a view of the same Lift the first field keeps: the same
// presses and the same places from the phone, so it needs no state of its own.
module Agenda {
    enum {
        ROW_DONE,
        ROW_NOW,
        ROW_AHEAD
    }

    // The set in hand, or the one the running rest leads to. Past the end once all are done.
    function at(lift as Lift) as Number { return lift.index; }

    function mark(lift as Lift, row as Number) as Number {
        if (row < lift.index) { return ROW_DONE; }
        return row == lift.index ? ROW_NOW : ROW_AHEAD;
    }

    // The first row to draw when `rows` fit. The set before the one in hand stays in view for
    // context, and a finished workout shows its last rows.
    function first(lift as Lift, rows as Number) as Number {
        var most = lift.sets.size() - rows;
        if (most <= 0) { return 0; }
        var from = (lift.finished() ? lift.sets.size() : lift.index) - (rows > 1 ? 1 : 0);
        return from < 0 ? 0 : (from > most ? most : from);
    }
}

import Toybox.Lang;
import Toybox.Test;

function thirtySets() as Array {
    var sets = [];
    for (var e = 0; e < 10; e++) {
        for (var s = 0; s < 3; s++) {
            sets.add([e, s, "Exercise " + e, null, "10 × 20 kg", 60, s + 1, 3, null]);
        }
    }
    return sets;
}

function planOf(sets as Array) as Lift {
    var lift = new Lift();
    lift.takePlan({ "k" => "plan", "v" => 1, "id" => "lift-1", "rev" => 1, "q" => 0, "p" => 1,
        "part" => 0, "parts" => 1, "sets" => sets });
    return lift;
}

(:test)
function theListFollowsTheSamePressesToTheSameSet(logger as Logger) as Boolean {
    var first = planOf(thirtySets());
    var second = planOf(thirtySets());
    for (var press = 0; press <= 61; press++) {
        Test.assertEqual(Agenda.at(second), Agenda.at(first));
        Test.assertEqual(second.resting, first.resting);
        Test.assertEqual(second.doneCount(), first.doneCount());
        first.forward(100 + press, 0);
        second.forward(100 + press, 0);
    }
    Test.assert(second.finished());
    return true;
}

(:test)
function theListKeepsTheSetInHandInViewForThirtySets(logger as Logger) as Boolean {
    for (var rows = 1; rows <= 8; rows++) {
        var lift = planOf(thirtySets());
        var last = -1;
        for (var press = 0; press <= 61; press++) {
            var from = Agenda.first(lift, rows);
            var shown = lift.sets.size() - from < rows ? lift.sets.size() - from : rows;
            var at = Agenda.at(lift);
            Test.assert(from >= last);
            Test.assert(lift.finished() ? from + shown == lift.sets.size() : at >= from && at < from + shown);
            Test.assertEqual(shown, rows);
            last = from;
            lift.forward(100 + press, 0);
        }
    }
    return true;
}

(:test)
function aPlaceFromThePhoneScrollsTheList(logger as Logger) as Boolean {
    var lift = planOf(thirtySets());
    Test.assert(lift.takePlace({ "k" => "place", "v" => 1, "id" => "lift-1", "rev" => 1, "q" => 0,
        "p" => 2, "e" => 8, "s" => 1, "rest" => 0, "rs" => null, "r" => 0 }));
    var from = Agenda.first(lift, 4);
    Test.assert(Agenda.at(lift) >= from && Agenda.at(lift) < from + 4);
    Test.assertEqual(Agenda.at(lift), 25);
    return true;
}

(:test)
function rowsAreMarkedDoneNowAhead(logger as Logger) as Boolean {
    var lift = planOf(thirtySets());
    lift.forward(100, 0);
    lift.forward(110, 0);
    Test.assertEqual(Agenda.mark(lift, 0), Agenda.ROW_DONE);
    Test.assertEqual(Agenda.mark(lift, 1), Agenda.ROW_NOW);
    Test.assertEqual(Agenda.mark(lift, 2), Agenda.ROW_AHEAD);
    return true;
}

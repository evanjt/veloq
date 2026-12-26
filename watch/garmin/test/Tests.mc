import Toybox.Activity;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;
import Toybox.Test;
import Toybox.WatchUi;

(:test)
function lapsWalkTheWorkout(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    var end = lift.forward(100, 120) as Array;
    Test.assertEqual(end[Lift.EV_MEANING], "end");
    Test.assertEqual(end[Lift.EV_SEQ], 1);
    Test.assertEqual(end[Lift.EV_SET], 0);
    Test.assertEqual(end[Lift.EV_HR], 120);
    Test.assert(lift.resting);
    Test.assertEqual(lift.restLeft(110), 20);
    Test.assertEqual(lift.restLeft(200), 0);
    var start = lift.forward(140, 0) as Array;
    Test.assertEqual(start[Lift.EV_MEANING], "start");
    Test.assertEqual(start[Lift.EV_SET], 1);
    Test.assertEqual(lift.index, 1);
    Test.assert(!lift.resting);
    lift.forward(200, 0);
    lift.forward(260, 0);
    var last = lift.forward(300, 0) as Array;
    Test.assertEqual(last[Lift.EV_MEANING], "end");
    Test.assertEqual(last[Lift.EV_EXERCISE], 1);
    Test.assert(lift.finished());
    Test.assertEqual(lift.doneCount(), 3);
    Test.assert(lift.forward(310, 0) == null);
    return true;
}

(:test)
function anOpenRestCountsUp(logger as Logger) as Boolean {
    var lift = liftWith([wireRow(0, 0, "Squat", "", "5 × 60 kg", 0, 1, 2, "", []),
        wireRow(0, 1, "Squat", "", "5 × 60 kg", 0, 2, 2, "", [])]);
    lift.forward(100, 0);
    Test.assert(lift.resting);
    Test.assertEqual(lift.restEnd, 0);
    Test.assertEqual(lift.restLeft(130), 0);
    Test.assertEqual(lift.restSoFar(130), 30);
    return true;
}

function hasRow(rows as Array, value as String, keep as String) as Boolean {
    for (var i = 0; i < rows.size(); i++) {
        var row = rows[i] as Array;
        if (value.equals(row[0]) && keep.equals(row[1])) { return true; }
    }
    return false;
}

(:test)
function theRestScreenSaysRestAndNamesTheNextSet(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    lift.forward(100, 120);
    var rows = new Face().restRows(lift, 110) as Array;
    Test.assertEqual(((rows[0] as Array)[0] as String).find("Rest"), 0);
    Test.assert(hasRow(rows, "Next: Row", " · Right"));
    var untimed = liftWith([wireRow(0, 0, "Squat", "", "5 × 60 kg", 0, 1, 2, "", []),
        wireRow(0, 1, "Squat", "", "5 × 60 kg", 0, 2, 2, "", [])]);
    untimed.forward(100, 0);
    var untimedRows = new Face().restRows(untimed, 130) as Array;
    Test.assertEqual(((untimedRows[0] as Array)[0] as String).find("Rest"), 0);
    Test.assert(hasRow(untimedRows, "Next: Squat", ""));
    return true;
}

(:test)
function undoReturnsToTheStepBeforeAtEveryPoint(logger as Logger) as Boolean {
    for (var steps = 0; steps <= 4; steps++) {
        var lift = liftWith(rowThenBench());
        for (var i = 0; i < steps; i++) { lift.forward(100 * (i + 1), 0); }
        var before = [lift.index, lift.resting, lift.doneCount(), lift.restStart, lift.restEnd];
        var step = lift.forward(1000, 0) as Array;
        var back = lift.back(1001) as Array;
        Test.assertEqual(back[Lift.EV_MEANING], "undo" + (step[Lift.EV_MEANING].equals("end") ? "End" : "Start"));
        Test.assertEqual(back[Lift.EV_EXERCISE], step[Lift.EV_EXERCISE]);
        Test.assertEqual(back[Lift.EV_SET], step[Lift.EV_SET]);
        Test.assertEqual(back[Lift.EV_SEQ], step[Lift.EV_SEQ] + 1);
        Test.assertEqual(lift.index, before[0]);
        Test.assertEqual(lift.resting, before[1]);
        Test.assertEqual(lift.doneCount(), before[2]);
        if (lift.resting) {
            Test.assertEqual(lift.restStart, before[3]);
            Test.assertEqual(lift.restEnd, before[4]);
        }
    }
    var fresh = liftWith(rowThenBench());
    Test.assert(fresh.back(0) == null);
    return true;
}

(:test)
function repsCorrectTheLastDoneSet(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    Test.assert(lift.reps(6, 50, lift.lastSet()) == null);
    lift.forward(100, 0);
    var reps = lift.reps(6, 110, lift.lastSet()) as Array;
    Test.assertEqual(reps[Lift.EV_MEANING], "reps");
    Test.assertEqual(reps[Lift.EV_SET], 0);
    Test.assertEqual(reps[Lift.EV_COUNT], 6);
    Test.assertEqual(lift.repsDone(0), 6);
    return true;
}

(:test)
function aWeightCorrectsTheLastDoneSetAndShowsAtOnce(logger as Logger) as Boolean {
    var sets = [
        wireRow(0, 0, "Row", "", "8 × 31 kg", 30, 1, 2, "", [27, 29, 31, 33, 35]),
        wireRow(0, 1, "Row", "", "8 × 31 kg", 0, 2, 2, "", [])
    ];
    var lift = liftWith(sets);
    Test.assert(lift.weight(33, 50, lift.lastSet()) == null);
    lift.forward(100, 0);
    Test.assert(lift.weightDone(0) == null);
    var event = lift.weight(33, 110, lift.lastSet()) as Array;
    Test.assertEqual(event[Lift.EV_MEANING], "weight");
    Test.assertEqual(event[Lift.EV_SET], 0);
    Test.assertEqual(event[Lift.EV_WEIGHT], 33);
    Test.assertEqual(lift.weightDone(0), 33);
    Test.assertEqual(Lift.weightText(lift.weightDone(0)), "33");
    Test.assertEqual(Lift.weightText(32.5), "32.5");
    Test.assertEqual(Lift.unitOf("8 × 31 kg"), "kg");
    var message = Outbox.message(event);
    Test.assertEqual(message["m"], "weight");
    Test.assertEqual(message["w"], 33);
    Test.assert(!message.hasKey("n"));
    lift.forward(140, 0);
    lift.forward(150, 0);
    Test.assert(lift.weight(30, 160, lift.lastSet()) == null);
    return true;
}

(:test)
function aLiftJoinedUnderWayCountsTheSetsDoneBeforeIt(logger as Logger) as Boolean {
    var sets = rowThenBench();
    var lift = new Lift();
    var joined = planMessage("lift-1", 1, 0, 1, 0, 1, sets);
    joined["done"] = 2;
    Test.assert(lift.takePlan(joined));
    Test.assertEqual(lift.doneCount(), 2);
    Test.assertEqual(lift.total(), 5);
    lift.forward(100, 0);
    Test.assertEqual(lift.doneCount(), 3);
    Test.assertEqual(lift.total(), 5);
    // The same lift sent again from the set in hand: the press is counted once, not twice.
    var again = planMessage("lift-1", 2, 0, 1, 0, 1, sets.slice(1, null));
    again["done"] = 3;
    Test.assert(lift.takePlan(again));
    Test.assertEqual(lift.doneCount(), 3);
    Test.assertEqual(lift.total(), 5);
    // The rest the join left running ends on the first press, and the set in hand on the second.
    lift.forward(200, 0);
    Test.assertEqual(lift.doneCount(), 3);
    lift.forward(300, 0);
    Test.assertEqual(lift.doneCount(), 4);
    // What the watch kept comes back as it was.
    var kept = new Lift();
    kept.restore(lift.keep());
    Test.assertEqual(kept.doneCount(), 4);
    return true;
}

(:test)
function aCountBelowOneIsNotRecorded(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    lift.forward(100, 0);
    var held = lift.lastSet();
    var made = lift.made;
    Test.assert(lift.reps(0, 110, held) == null);
    Test.assertEqual(lift.made, made);
    Test.assertEqual(lift.repsDone(0), -1);
    Test.assert(lift.reps(1, 120, held) != null);
    return true;
}

(:test)
function theRepsListStartsAtOneAndReachesPastTheSetsOwnCount(logger as Logger) as Boolean {
    var lift = liftWith([wireRow(0, 0, "Row", "", "8 × 31 kg", 0, 1, 1, "", [])]);
    var set = lift.sets[0] as Array;
    var choices = LiftMenu.repsChoices(set);
    Test.assertEqual(choices[0], 1);
    Test.assertEqual(LiftMenu.repsFocus(lift, set, choices), 7);
    var many = liftWith([wireRow(0, 0, "Row", "", "50 × 20 kg", 0, 1, 1, "", [])]);
    var big = many.sets[0] as Array;
    var bigChoices = LiftMenu.repsChoices(big);
    Test.assertEqual(bigChoices[LiftMenu.repsFocus(many, big, bigChoices)], 50);
    // A target that names no count focuses the first item.
    var unknown = liftWith([wireRow(0, 0, "Row", "", "?", 0, 1, 1, "", [])]);
    var none = unknown.sets[0] as Array;
    Test.assertEqual(LiftMenu.repsFocus(unknown, none, LiftMenu.repsChoices(none)), 0);
    return true;
}

(:test)
function aHoldIsCorrectedInSecondsAroundItsTarget(logger as Logger) as Boolean {
    var lift = liftWith([wireRow(0, 0, "Plank", "", "60 s", 0, 1, 1, "", [])]);
    var set = lift.sets[0] as Array;
    Test.assert(Lift.timedOf(set));
    var choices = LiftMenu.repsChoices(set);
    Test.assertEqual(choices[LiftMenu.repsFocus(lift, set, choices)], 60);
    Test.assert((choices[choices.size() - 1] as Number) > 60);
    var odd = liftWith([wireRow(0, 0, "Plank", "", "42 s", 0, 1, 1, "", [])]);
    var oddSet = odd.sets[0] as Array;
    var oddChoices = LiftMenu.repsChoices(oddSet);
    Test.assertEqual(oddChoices[LiftMenu.repsFocus(odd, oddSet, oddChoices)], 42);
    // A weight alone gives no focus: its number is not a count.
    var weight = liftWith([wireRow(0, 0, "Carry", "", "31 kg", 0, 1, 1, "", [])]);
    var carried = weight.sets[0] as Array;
    Test.assertEqual(Lift.countOf(carried), 0);
    Test.assertEqual(LiftMenu.repsFocus(weight, carried, LiftMenu.repsChoices(carried)), 0);
    return true;
}

(:test)
function theRepsItemLabelFollowsACorrection(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    var face = new Face();
    lift.forward(100, 0);
    var held = lift.lastSet() as Array;
    var before = LiftMenu.repsLabel(face, lift, held);
    Test.assert(before.find("8 × 31 kg") != null);
    lift.reps(5, 110, held);
    var after = LiftMenu.repsLabel(face, lift, held);
    Test.assertEqual(after, face.name(held) + ", 5");
    return true;
}

// The reps menu holds the set it opened on. A plan taken meanwhile restarts the count at the
// first set, so nothing is done last and a choice names no set: no event, no number, no error.
(:test)
function aPlanTakenWhileTheRepsMenuIsOpenWritesNoNumber(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    var face = new Face();
    lift.forward(100, 0);
    var held = lift.lastSet() as Array;
    Test.assert(lift.takePlan(planMessage("lift-1", 2, 0, 1, 3, 3, rowThenBench())));
    Test.assertEqual(lift.index, 0);
    var made = lift.made;
    Test.assert(lift.reps(7, 200, held) == null);
    Test.assertEqual(lift.made, made);
    Test.assertEqual(lift.repsDone(0), -1);
    Test.assertEqual(LiftMenu.repsLabel(face, lift, held), face.name(held) + ", 8 × 31 kg");
    return true;
}

// A place from the phone moves the lift on by one set while the reps menu is open on the set
// before. The number is refused, not written to the set now done last.
(:test)
function aPlaceMovingOnWhileTheRepsMenuIsOpenWritesNoNumber(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    lift.forward(100, 0);
    var held = lift.lastSet() as Array;
    Test.assert(lift.takePlace({ "k" => "place", "v" => 1, "id" => "lift-1", "rev" => 1, "at" => 300,
        "q" => 2, "p" => 4, "e" => 1, "s" => 0, "rest" => 0, "rs" => null, "r" => 0, "left" => 0 }));
    Test.assertEqual(lift.index, 2);
    Test.assert(lift.reps(7, 310, held) == null);
    Test.assertEqual(lift.repsDone(0), -1);
    Test.assertEqual(lift.repsDone(1), -1);
    return true;
}

// A place naming a set the plan does not hold is ignored: the watch stays where it was and is
// not taken to the end of the lift.
(:test)
function aPlaceNamingASetOutsideThePlanLeavesTheIndexWhereItWas(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    lift.forward(100, 0);
    var before = lift.index;
    Test.assert(!lift.takePlace({ "k" => "place", "v" => 1, "id" => "lift-1", "rev" => 1, "at" => 300,
        "q" => 2, "p" => 4, "e" => 9, "s" => 9, "rest" => 0, "rs" => null, "r" => 0, "left" => 0 }));
    Test.assertEqual(lift.index, before);
    Test.assert(!lift.finished());
    return true;
}

// The same for the weight menu: the choice is refused and the weight goes to no set.
(:test)
function aPlaceMovingOnWhileTheWeightMenuIsOpenWritesNoWeight(logger as Logger) as Boolean {
    var sets = [
        wireRow(0, 0, "Row", "", "8 × 31 kg", 30, 1, 3, "", [27, 29, 31, 33, 35]),
        wireRow(0, 1, "Row", "", "8 × 31 kg", 30, 2, 3, "", [27, 29, 31, 33, 35]),
        wireRow(0, 2, "Row", "", "8 × 31 kg", 0, 3, 3, "", [27, 29, 31, 33, 35])
    ];
    var lift = liftWith(sets);
    var face = new Face();
    lift.forward(100, 0);
    var held = lift.lastSet() as Array;
    Test.assert(lift.takePlace({ "k" => "place", "v" => 1, "id" => "lift-1", "rev" => 1, "at" => 300,
        "q" => 2, "p" => 4, "e" => 0, "s" => 2, "rest" => 0, "rs" => null, "r" => 0, "left" => 0 }));
    Test.assertEqual(lift.index, 2);
    Test.assert(lift.weight(33, 310, held) == null);
    Test.assert(lift.weightDone(0) == null);
    Test.assert(lift.weightDone(1) == null);
    Test.assertEqual(LiftMenu.weightLabel(face, lift, held), face.name(held) + ", 8 × 31 kg");
    return true;
}

// Reads outside the plan answer nothing rather than reaching past the end of the sets.
(:test)
function anIndexOutsideThePlanAnswersNothing(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    Test.assertEqual(lift.repsDone(-1), -1);
    Test.assertEqual(lift.repsDone(3), -1);
    Test.assert(lift.weightChoices(-1) == null);
    Test.assert(lift.weightChoices(3) == null);
    Test.assert(lift.weightDone(3) == null);
    Test.assert(lift.lastSet() == null);
    Test.assert(lift.reps(7, 100, null) == null);
    Test.assert(lift.reps(7, 100, lift.lastSet()) == null);
    return true;
}

(:test)
function anEventStaysQueuedUntilItIsNamed(logger as Logger) as Boolean {
    var box = new Outbox();
    var lift = liftWith(rowThenBench());
    box.add(lift.forward(100, 0) as Array);
    box.add(lift.forward(200, 0) as Array);
    Test.assertEqual((box.next(0) as Array)[Lift.EV_SEQ], 1);
    Test.assertEqual((box.next(1) as Array)[Lift.EV_SEQ], 2);
    Test.assert(box.next(2) == null);
    box.ack("lift-1", 1);
    Test.assertEqual(box.size(), 1);
    Test.assert(box.next(3000) == null);
    Test.assertEqual((box.next(Outbox.RESEND_MS + 2) as Array)[Lift.EV_SEQ], 2);
    box.ack("other", 9);
    Test.assertEqual(box.size(), 1);
    box.ack("lift-1", 2);
    box.ack("lift-1", 2);
    Test.assertEqual(box.size(), 0);
    Test.assert(box.next(99999) == null);
    return true;
}

(:test)
function aResendWaitsLongerWithNoWordFromThePhoneAndStartsAgainWhenItIsHeard(logger as Logger) as Boolean {
    var box = new Outbox();
    var lift = liftWith(rowThenBench());
    box.add(lift.forward(100, 0) as Array);
    box.next(0);
    Test.assert(box.next(Outbox.RESEND_MS) != null);
    // The second wait is twice the first.
    Test.assert(box.next(Outbox.RESEND_MS + Outbox.RESEND_MS) == null);
    Test.assert(box.next(Outbox.RESEND_MS + Outbox.RESEND_MS * 2) != null);
    for (var i = 0; i < 10; i++) {
        box.next(1000000 * (i + 1));
        box.next(1000000 * (i + 1) + Outbox.RESEND_MAX_MS);
    }
    Test.assertEqual(box.gapMs, Outbox.RESEND_MAX_MS);
    box.heard();
    Test.assertEqual(box.gapMs, Outbox.RESEND_MS);
    return true;
}

(:test)
function aStopWaitingForThePhoneIsFoundByItsSession(logger as Logger) as Boolean {
    var box = new Outbox();
    var lift = liftWith(rowThenBench());
    box.add(lift.forward(100, 0) as Array);
    Test.assert(!box.stops("lift-1"));
    box.add(lift.stop(200) as Array);
    Test.assert(box.stops("lift-1"));
    Test.assert(!box.stops("lift-2"));
    return true;
}

(:test)
function aResendGoesOldestFirst(logger as Logger) as Boolean {
    var box = new Outbox();
    var lift = liftWith(rowThenBench());
    box.add(lift.forward(100, 0) as Array);
    box.add(lift.forward(200, 0) as Array);
    box.next(0);
    box.next(0);
    Test.assertEqual((box.next(Outbox.RESEND_MS) as Array)[Lift.EV_SEQ], 1);
    Test.assertEqual((box.next(Outbox.RESEND_MS) as Array)[Lift.EV_SEQ], 2);
    return true;
}

(:test)
function theMessageIsTheProtocolsEvent(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    var message = Outbox.message(lift.forward(1800000000, 131) as Array);
    Test.assertEqual(message["k"], "ev");
    Test.assertEqual(message["v"], 1);
    Test.assertEqual(message["id"], "lift-1");
    Test.assertEqual(message["q"], 1);
    Test.assertEqual(message["p"], 1);
    Test.assertEqual(message["t"], 1800000000);
    Test.assertEqual(message["e"], 0);
    Test.assertEqual(message["s"], 0);
    Test.assertEqual(message["m"], "end");
    Test.assertEqual(message["hr"], 131);
    Test.assert(!message.hasKey("n"));
    return true;
}

(:test)
function aPlanIsUsedOnlyOnceEveryPartIsIn(logger as Logger) as Boolean {
    var sets = rowThenBench();
    var lift = new Lift();
    Test.assert(!lift.takePlan(planMessage("lift-1", 2, 1, 2, 0, 1, sets.slice(2, null))));
    Test.assert(!lift.hasPlan());
    Test.assert(lift.takePlan(planMessage("lift-1", 2, 0, 2, 0, 1, sets.slice(0, 2))));
    Test.assertEqual(lift.sets.size(), 3);
    Test.assertEqual((lift.sets[2] as Array)[2], "Bench");
    Test.assert(!lift.takePlan(planMessage("lift-1", 1, 0, 1, 0, 1, sets.slice(0, 1))));
    Test.assertEqual(lift.sets.size(), 3);
    return true;
}

(:test)
function aPlaceFromThePhoneMovesTheWatch(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    lift.forward(100, 0);
    Test.assert(lift.takePlace({ "k" => "place", "v" => 1, "id" => "lift-1", "rev" => 1, "at" => 500,
        "q" => 1, "p" => 4, "e" => 1, "s" => 0, "rest" => 1, "rs" => 480, "r" => 90, "left" => 70 }));
    Test.assertEqual(lift.index, 2);
    Test.assert(lift.resting);
    Test.assertEqual(lift.restEnd, 570);
    Test.assertEqual(lift.place, 4);
    Test.assertEqual(lift.doneCount(), 2);
    var press = lift.forward(600, 0) as Array;
    Test.assertEqual(press[Lift.EV_PLACE], 4);
    Test.assertEqual(press[Lift.EV_SEQ], 2);
    Test.assert(lift.takePlace({ "k" => "place", "v" => 1, "id" => "lift-1", "rev" => 1, "at" => 700,
        "q" => 2, "p" => 5, "e" => null, "s" => null, "rest" => 0, "rs" => null, "r" => 0, "left" => 0 }));
    Test.assert(lift.finished());
    Test.assert(!lift.takePlace({ "k" => "place", "v" => 1, "id" => "lift-1", "rev" => 7, "at" => 700,
        "q" => 2, "p" => 6, "e" => 0, "s" => 0, "rest" => 0, "rs" => null, "r" => 0, "left" => 0 }));
    return true;
}

(:test)
function aPlaceBehindThePressesTheWatchHoldsIsDropped(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    lift.forward(100, 0);
    lift.forward(200, 0);
    lift.forward(300, 0);
    Test.assertEqual(lift.index, 2);
    var stale = { "k" => "place", "v" => 1, "id" => "lift-1", "rev" => 1, "at" => 400,
        "q" => 0, "p" => 1, "e" => 0, "s" => 0, "rest" => 0, "rs" => null, "r" => 0, "left" => 0 };
    Test.assert(!lift.takePlace(stale));
    Test.assertEqual(lift.index, 2);
    Test.assertEqual(lift.doneCount(), 2);
    stale["q"] = 2;
    Test.assert(!lift.takePlace(stale));
    Test.assertEqual(lift.index, 2);
    stale["p"] = 0;
    stale["q"] = 3;
    Test.assert(!lift.takePlace(stale));
    Test.assertEqual(lift.index, 2);
    stale["p"] = 2;
    stale["q"] = 0;
    Test.assert(lift.takePlace(stale));
    Test.assertEqual(lift.index, 0);
    Test.assertEqual(lift.place, 2);
    return true;
}

(:test)
function aNewSessionStartsItsOwnCount(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    lift.forward(100, 0);
    lift.forward(200, 0);
    Test.assert(lift.takePlan(planMessage("lift-2", 1, 0, 1, 0, 1, rowThenBench())));
    Test.assertEqual(lift.index, 0);
    Test.assert(!lift.resting);
    Test.assertEqual(lift.doneCount(), 0);
    Test.assertEqual((lift.forward(300, 0) as Array)[Lift.EV_SEQ], 1);
    return true;
}

(:test)
function aWatchThatLostItsCountTakesThePhones(logger as Logger) as Boolean {
    var lift = new Lift();
    lift.takePlan(planMessage("lift-1", 3, 0, 1, 7, 2, rowThenBench()));
    Test.assertEqual((lift.forward(100, 0) as Array)[Lift.EV_SEQ], 8);
    return true;
}

(:test)
function aChangedPlanKeepsWhatIsDone(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    lift.forward(100, 0);
    lift.forward(200, 0);
    lift.forward(300, 0);
    Test.assertEqual(lift.doneCount(), 2);
    var reopened = rowThenBench().slice(1, null);
    // The first set is done outside the plan, so the phone says so.
    var changed = planMessage("lift-1", 2, 0, 1, 3, 3, reopened);
    changed["done"] = 1;
    Test.assert(lift.takePlan(changed));
    Test.assertEqual(lift.doneCount(), 1);
    Test.assertEqual(lift.index, 0);
    return true;
}

(:test)
function theLiftSurvivesARestart(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    lift.forward(100, 0);
    lift.reps(7, 105, lift.lastSet());
    var box = new Outbox();
    box.add(lift.forward(130, 0) as Array);
    var kept = new Lift();
    kept.restore(lift.keep());
    var keptBox = new Outbox();
    keptBox.restore(box.keep());
    Test.assertEqual(kept.id, "lift-1");
    Test.assertEqual(kept.index, 1);
    Test.assertEqual(kept.resting, false);
    Test.assertEqual(kept.repsDone(0), 7);
    Test.assertEqual(kept.doneCount(), 1);
    Test.assertEqual(keptBox.size(), 1);
    Test.assertEqual((kept.forward(200, 0) as Array)[Lift.EV_SEQ], 4);
    return true;
}

(:test)
function aLiftRestoredBehindItsOutboxNumbersTheNextPressAfterIt(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    var box = new Outbox();
    box.add(lift.forward(100, 0) as Array);
    box.add(lift.forward(130, 0) as Array);
    var kept = lift.keep();
    kept["q"] = 1;
    var restored = new Lift();
    restored.restore(kept);
    restored.reach(box.highest("lift-1"));
    Test.assertEqual((restored.forward(200, 0) as Array)[Lift.EV_SEQ], 3);
    return true;
}

(:test)
function pauseAndResumeNameTheSetInHandAndLeaveTheLiftOpen(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    lift.forward(100, 0);
    var pause = lift.pause(200) as Array;
    Test.assertEqual(pause[Lift.EV_MEANING], "pause");
    Test.assertEqual(pause[Lift.EV_SET], 1);
    Test.assertEqual((lift.resume(300) as Array)[Lift.EV_MEANING], "resume");
    Test.assert(lift.stop(400) != null);
    Test.assert(lift.pause(500) == null);
    Test.assert(new Lift().pause(0) == null);
    return true;
}

(:test)
function stopNamesTheSetInHand(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    lift.forward(100, 0);
    var stop = lift.stop(200) as Array;
    Test.assertEqual(stop[Lift.EV_MEANING], "stop");
    Test.assertEqual(stop[Lift.EV_SET], 1);
    Test.assert(lift.stop(300) == null);
    Test.assert(new Lift().stop(0) == null);
    return true;
}

(:test)
function aFullOutboxTakesNoMoreAndTheCountHolds(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    var box = new Outbox();
    Test.assert(box.add(lift.forward(0, 0) as Array));
    for (var i = 1; i < Outbox.LIMIT; i++) { Test.assert(box.add(lift.reps(1, i, lift.lastSet()) as Array)); }
    var made = lift.made;
    Test.assert(!box.add(lift.reps(2, 9999, lift.lastSet()) as Array));
    lift.unmake();
    Test.assertEqual(lift.made, made);
    return true;
}

(:test)
function aReadingGoesEveryFiveSecondsAndNeverAgain(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    var pulse = new Pulse();
    var first = pulse.take(1000, 500, lift, 120, false, false) as Dictionary;
    Test.assertEqual(first["k"], "hr");
    Test.assertEqual(first["id"], "lift-1");
    Test.assertEqual(first["t"], 500);
    Test.assertEqual(first["b"], 120);
    Test.assert(pulse.take(1001, 501, lift, 121, false, false) == null);
    Test.assert(pulse.take(5999, 505, lift, 121, false, false) == null);
    var next = pulse.take(6000, 506, lift, 130, false, false) as Dictionary;
    Test.assertEqual(next["b"], 130);
    return true;
}

(:test)
function aWaitingEventGoesBeforeAReading(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    var pulse = new Pulse();
    Test.assert(pulse.take(1000, 500, lift, 120, true, false) == null);
    Test.assert(pulse.take(1100, 500, lift, 120, false, true) == null);
    Test.assert(pulse.take(1200, 500, lift, 120, false, false) != null);
    return true;
}

(:test)
function aLiftStartedEmptyIsLiveAndTheTimerAndPulseStillWork(logger as Logger) as Boolean {
    var lift = liftWith([]);
    Test.assert(!lift.hasPlan());
    Test.assert(lift.live());
    Test.assert(lift.finished());
    Test.assertEqual(lift.hello("test")["id"], "lift-1");
    var pulse = new Pulse();
    Test.assert(pulse.take(1000, 500, lift, 120, false, false) != null);
    var paused = lift.pause(10) as Array;
    Test.assertEqual(paused[Lift.EV_EXERCISE], 0);
    Test.assertEqual(paused[Lift.EV_SET], 0);
    Test.assertEqual(paused[Lift.EV_MEANING], "pause");
    Test.assert(lift.resume(20) != null);
    var stopped = lift.stop(30) as Array;
    Test.assertEqual(stopped[Lift.EV_MEANING], "stop");
    Test.assert(!lift.live());
    Test.assert(lift.stop(40) == null);
    Test.assert(pulse.take(9000, 600, lift, 120, false, false) == null);
    return true;
}

(:test)
function aStoppedLiftTakesThePlaceThatCarriesItOn(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    lift.forward(100, 0);
    var stop = lift.stop(200) as Array;
    Test.assertEqual(lift.made, 2);
    Test.assert(lift.stopped);
    // Nothing on a stopped lift makes an event.
    Test.assert(lift.forward(210, 0) == null);
    Test.assert(lift.back(210) == null);
    Test.assert(lift.reps(8, 210, lift.lastSet()) == null);
    Test.assert(lift.pause(210) == null);
    Test.assert(lift.resume(210) == null);
    Test.assertEqual(lift.index, 1);

    // A place that does not say the lift runs, or one made before the stop was heard, leaves it.
    Test.assert(!lift.takePlace({ "k" => "place", "v" => 1, "id" => "lift-1", "rev" => 1, "at" => 300,
        "q" => 2, "p" => 2, "e" => 0, "s" => 1, "rest" => 0, "rs" => null, "r" => 0, "run" => 0, "left" => 0 }));
    Test.assert(!lift.takePlace({ "k" => "place", "v" => 1, "id" => "lift-1", "rev" => 1, "at" => 300,
        "q" => 1, "p" => 2, "e" => 0, "s" => 1, "rest" => 0, "rs" => null, "r" => 0, "run" => 1, "left" => 0 }));
    Test.assert(lift.stopped);

    // The phone heard the stop and carried the lift on.
    Test.assert(lift.takePlace({ "k" => "place", "v" => 1, "id" => "lift-1", "rev" => 1, "at" => 400,
        "q" => 2, "p" => 2, "e" => 0, "s" => 1, "rest" => 0, "rs" => null, "r" => 0, "run" => 1, "left" => 0 }));
    Test.assert(!lift.stopped);
    Test.assert(lift.live());
    var pulse = new Pulse();
    Test.assert(pulse.take(1000, 500, lift, 120, false, false) != null);
    var paused = lift.pause(500) as Array;
    Test.assertEqual(paused[Lift.EV_MEANING], "pause");
    return true;
}

(:test)
function noReadingGoesWithoutALiveLiftOrAHeartRate(logger as Logger) as Boolean {
    var pulse = new Pulse();
    Test.assert(pulse.take(1000, 500, new Lift(), 120, false, false) == null);
    var lift = liftWith(rowThenBench());
    Test.assert(pulse.take(1000, 500, lift, 0, false, false) == null);
    pulse.pause();
    Test.assert(pulse.take(1000, 500, lift, 120, false, false) == null);
    pulse.resume();
    Test.assert(pulse.take(1000, 500, lift, 120, false, false) != null);
    lift.stop(600);
    Test.assert(pulse.take(9000, 600, lift, 120, false, false) == null);
    return true;
}

function startsMessage() as Dictionary {
    return { "k" => "starts", "v" => 1, "at" => 1000, "entries" => [
        ["blank", "", "Blank lift", "Start empty"],
        ["workout", "w-7", "Pull day", "6 exercises"]
    ] };
}

(:test)
function twoStartsFillTheListAndTheChoiceNamesItsKindAndId(logger as Logger) as Boolean {
    var starts = new Starts();
    Test.assert(starts.take(startsMessage()));
    Test.assertEqual(starts.entries.size(), 2);
    var choice = starts.begin(1) as Dictionary;
    Test.assertEqual(choice["k"], "begin");
    Test.assertEqual(choice["c"], "workout");
    Test.assertEqual(choice["i"], "w-7");
    Test.assert(starts.begin(2) == null);
    Test.assert(starts.begin(-1) == null);
    return true;
}

// The phone sends a start list only when no lift is live, so the list wins over a lift the watch
// still holds: the lift of a finished activity was refusing every later list. A plan taken after
// the list still empties it.
(:test)
function aStartListWinsOverAHeldLiftAndALaterPlanEmptiesIt(logger as Logger) as Boolean {
    var starts = new Starts();
    var lift = liftWith(rowThenBench());
    Test.assert(starts.take(startsMessage()));
    Test.assertEqual(starts.entries.size(), 2);
    lift.drop();
    Test.assert(!lift.hasPlan());
    Test.assert(lift.id == null);
    lift.takePlan(planMessage("lift-2", 1, 0, 1, 0, 1, rowThenBench()));
    starts.clear();
    Test.assertEqual(starts.entries.size(), 0);
    return true;
}

// With no lift the screen says one thing: starting, then no answer, then the phone out of reach,
// then Veloq not heard, then ended on the phone, then no lift yet. The hint follows the same
// choice, so the two never disagree or draw over each other.
(:test)
function waitingTextIsTheOneSourceOfTheNoLiftLine(logger as Logger) as Boolean {
    var face = new Face();
    var starts = new Starts();
    starts.take(startsMessage());
    Test.assertEqual(face.waitingText(starts, false, 100, false, true, true), Rez.Strings.Waiting);
    Test.assertEqual(face.waitingHint(starts, false, 100, false, true), Rez.Strings.WaitingHint);
    Test.assertEqual(face.waitingText(starts, true, 100, false, true, true), Rez.Strings.Over);
    Test.assertEqual(face.waitingHint(starts, true, 100, false, true), Rez.Strings.WaitingHint);
    starts.choose(1, 100);
    Test.assertEqual(face.waitingText(starts, true, 110, false, true, true), Rez.Strings.Starting);
    Test.assert(face.waitingHint(starts, true, 110, false, true) == null);
    Test.assertEqual(face.waitingText(starts, true, 130, false, true, true), Rez.Strings.NoAnswer);
    Test.assertEqual(face.waitingHint(starts, true, 130, false, true), Rez.Strings.NoAnswerHint);
    return true;
}

(:test)
function aPhoneOutOfReachIsTheLineBeforeAnythingAboutVeloqOrTheLift(logger as Logger) as Boolean {
    var face = new Face();
    var starts = new Starts();
    Test.assertEqual(face.waitingText(starts, false, 100, false, false, true), Rez.Strings.PhoneAway);
    Test.assertEqual(face.waitingText(starts, true, 100, false, false, false), Rez.Strings.PhoneAway);
    Test.assertEqual(face.waitingHint(starts, false, 100, false, false), Rez.Strings.PhoneAwayHint);
    // In reach and nothing heard since the screen opened: Veloq is what to open.
    Test.assertEqual(face.waitingText(starts, false, 100, false, true, false), Rez.Strings.OpenVeloq);
    Test.assertEqual(face.waitingHint(starts, false, 100, false, true), Rez.Strings.WaitingHint);
    // A field that needs updating says so whatever the link does.
    Test.assertEqual(face.waitingText(starts, false, 100, true, false, false), Rez.Strings.UpdateField);
    return true;
}

(:test)
function theClockPlaceSaysPressStartWhilePausedAndTheTimeWhileRunning(logger as Logger) as Boolean {
    var face = new Face();
    Test.assertEqual(face.head(Activity.TIMER_STATE_OFF, 0), face.text(Rez.Strings.PressStart));
    Test.assertEqual(face.head(Activity.TIMER_STATE_STOPPED, 75), face.text(Rez.Strings.Paused));
    Test.assertEqual(face.head(Activity.TIMER_STATE_PAUSED, 75), face.text(Rez.Strings.Paused));
    Test.assertEqual(face.head(Activity.TIMER_STATE_ON, 75), "1:15");
    Test.assert(Face.paused(Activity.TIMER_STATE_PAUSED));
    Test.assert(!Face.paused(Activity.TIMER_STATE_ON));
    Test.assert(!Face.paused(Activity.TIMER_STATE_OFF));
    var rest = new Face().restShared(Activity.TIMER_STATE_ON, 51);
    Test.assertEqual(rest, face.text(Rez.Strings.Rest) + " 0:51");
    Test.assertEqual(new Face().restShared(Activity.TIMER_STATE_PAUSED, 51), face.text(Rez.Strings.Paused));
    return true;
}

(:test)
function theSetLineSaysLapEndsTheSetUntilTheFirstSetEnds(logger as Logger) as Boolean {
    var face = new Face();
    var lift = liftWith(rowThenBench());
    Test.assertEqual(face.setLine(lift), face.text(Rez.Strings.LapEnds));
    lift.forward(100, 0);
    Test.assert(face.setLine(lift).find("1/") != null);
    Test.assert(!face.setLine(lift).equals(face.text(Rez.Strings.LapEnds)));
    return true;
}

(:test)
function anEmptyLiftIsTheOnlyOneTheWatchMayClear(logger as Logger) as Boolean {
    var lift = new Lift();
    Test.assert(!lift.dropEmpty());
    lift.id = "lift-empty";
    lift.began = 1000;
    Test.assert(lift.empty());
    Test.assert(lift.dropEmpty());
    Test.assert(lift.id == null);
    Test.assertEqual(lift.began, 0);
    var held = liftWith(rowThenBench());
    Test.assert(!held.empty());
    Test.assert(!held.dropEmpty());
    Test.assert(held.hasPlan());
    // Every set done is not empty: the lift holds work.
    for (var press = 0; press < 5; press++) { held.forward(100 + press, 0); }
    Test.assert(!held.empty());
    Test.assert(!held.dropEmpty());
    return true;
}

(:test)
function anEmptyLiftKeptByAnOlderFieldIsLetGoWhenTheFieldOpens(logger as Logger) as Boolean {
    var empty = new Lift();
    empty.id = "lift-empty";
    empty.began = 1000;
    var reopened = new Lift();
    Test.assert(reopened.reopen(empty.keep()));
    Test.assert(reopened.id == null);
    Test.assert(!reopened.hello("1.1.0").hasKey("id"));
    var held = liftWith(rowThenBench());
    var again = new Lift();
    Test.assert(!again.reopen(held.keep()));
    Test.assertEqual(again.hello("1.1.0")["id"], "lift-1");
    return true;
}

(:test)
function whenALiftBeganIsKeptWithIt(logger as Logger) as Boolean {
    var lift = new Lift();
    lift.id = "lift-1";
    lift.began = 1234;
    var restored = new Lift();
    restored.restore(lift.keep());
    Test.assertEqual(restored.began, 1234);
    restored.drop();
    Test.assertEqual(restored.began, 0);
    var old = lift.keep();
    old.remove("b");
    restored.restore(old);
    Test.assertEqual(restored.began, 0);
    Test.assertEqual(Face.stamp(7, 5, 24, 12, true), "07:05");
    Test.assertEqual(Face.stamp(7, 5, 24, 12, false), "24.12 07:05");
    Test.assertEqual(new Face().startedText(0, 5000), "");
    return true;
}

(:test)
function theStatusRowsSayWhatTheWatchHoldsAndWhatIsWaiting(logger as Logger) as Boolean {
    var face = new Face();
    var none = new Lift();
    // The phone away.
    var away = LiftMenu.statusRows(face, false, null, none, 0, 100);
    Test.assertEqual((away[0] as Array)[0], face.text(Rez.Strings.StatusPhone));
    Test.assertEqual((away[0] as Array)[1], face.text(Rez.Strings.NotInReach));
    // The phone near and Veloq unheard.
    var near = LiftMenu.statusRows(face, true, null, none, 0, 100);
    Test.assertEqual((near[0] as Array)[0], face.text(Rez.Strings.StatusPhone));
    Test.assertEqual((near[0] as Array)[1], face.text(Rez.Strings.InReach));
    Test.assertEqual((near[1] as Array)[0], face.text(Rez.Strings.StatusVeloq));
    Test.assertEqual((near[1] as Array)[1], face.text(Rez.Strings.NotHeard));
    Test.assertEqual((near[2] as Array)[0], face.text(Rez.Strings.StatusHolds));
    Test.assertEqual((near[2] as Array)[1], face.text(Rez.Strings.Waiting));
    // Heard 8 s ago, and a minute and an hour later.
    var heard = LiftMenu.statusRows(face, true, 8, none, 0, 100);
    Test.assertEqual((heard[1] as Array)[1], "8 s ago");
    Test.assertEqual((LiftMenu.statusRows(face, true, 125, none, 0, 100)[1] as Array)[1], "2 min ago");
    Test.assertEqual((LiftMenu.statusRows(face, true, 7300, none, 0, 100)[1] as Array)[1], "2 h ago");
    // An empty lift, with no start kept.
    var empty = new Lift();
    empty.id = "lift-empty";
    var held = LiftMenu.statusRows(face, true, 8, empty, 0, 100);
    Test.assertEqual((held[2] as Array)[1], face.text(Rez.Strings.StartEmpty));
    // Three presses waiting, and the version in the last row.
    var sending = LiftMenu.statusRows(face, true, 8, liftWith(rowThenBench()), 3, 100);
    Test.assertEqual((sending[3] as Array)[1], "3");
    Test.assertEqual((sending[2] as Array)[1], "3 sets");
    Test.assertEqual((sending[4] as Array)[1], FieldVersion.VALUE);
    Test.assertEqual(sending.size(), 5);
    return true;
}

(:test)
function aChoiceIsDueAgainEveryFiveSecondsUntilAPlanOrThirtySeconds(logger as Logger) as Boolean {
    var starts = new Starts();
    starts.take(startsMessage());
    starts.choose(1, 100);
    Test.assert(starts.starting(100));
    Test.assertEqual((starts.due(100) as Dictionary)["i"], "w-7");
    Test.assert(starts.due(103) == null);
    Test.assert(starts.due(105) != null);
    Test.assert(starts.due(129) != null);
    Test.assert(starts.starting(129));
    Test.assert(!starts.unanswered(129));
    Test.assert(starts.due(130) == null);
    Test.assert(!starts.starting(130));
    Test.assert(starts.unanswered(130));
    starts.choose(1, 200);
    starts.clear();
    Test.assert(starts.due(210) == null);
    Test.assert(!starts.unanswered(260));
    starts.take(startsMessage());
    starts.choose(0, 300);
    starts.take(startsMessage());
    Test.assert(starts.due(305) != null);
    starts.take({ "k" => "starts", "v" => 1, "entries" => [["workout", "w-9", "Push day", "5 exercises"]] });
    Test.assert(starts.due(310) == null);
    return true;
}

(:test)
function aStoppedLiftRestoredIntoANewActivityIsDroppedAndWritesNoId(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    lift.stop(500);
    var restored = new Lift();
    restored.restore(lift.keep());
    Test.assert(restored.id == null);
    Test.assert(!restored.hasPlan());
    Test.assert(!restored.stopped);
    return true;
}

(:test)
function aLiftThatIsNotStoppedSurvivesARestore(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    var restored = new Lift();
    restored.restore(lift.keep());
    Test.assertEqual(restored.id, "lift-1");
    Test.assert(restored.hasPlan());
    return true;
}

// The phone finished or discarded the lift: a watch holding that session lets it go with its
// waiting presses, and an over for another session changes nothing.
(:test)
function anOverDropsTheLiftItNamesAndLeavesAnotherUnchanged(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    var outbox = new Outbox();
    outbox.add(lift.forward(100, 0) as Array);
    Test.assert(!lift.takeOver({ "k" => "over", "v" => 1, "id" => "lift-9", "at" => 200 }));
    Test.assert(lift.hasPlan());
    Test.assertEqual(lift.id, "lift-1");
    Test.assert(lift.takeOver({ "k" => "over", "v" => 1, "id" => "lift-1", "at" => 200 }));
    outbox.ack("lift-1", 2147483647);
    Test.assert(lift.id == null);
    Test.assert(!lift.hasPlan());
    Test.assert(!lift.live());
    Test.assertEqual(outbox.size(), 0);
    Test.assert(!lift.takeOver({ "k" => "over", "v" => 1, "id" => "lift-1", "at" => 201 }));
    return true;
}

(:test)
function aDroppedLiftTheOutboxStillHoldsResumesAboveItsHighestNumber(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    var outbox = new Outbox();
    for (var i = 0; i < 4; i++) { outbox.add(lift.forward(100 + i, 0) as Array); }
    outbox.add(lift.stop(200) as Array);
    Test.assertEqual(outbox.highest("lift-1"), 5);
    lift.drop();
    Test.assertEqual(outbox.size(), 5);
    // The phone resumes the lift with its own count at 4.
    Test.assert(lift.takePlan(planMessage("lift-1", 2, 0, 1, 4, 1, rowThenBench())));
    lift.reach(outbox.highest("lift-1"));
    var next = lift.forward(300, 0) as Array;
    Test.assertEqual(next[Lift.EV_SEQ], 6);
    Test.assertEqual(outbox.highest("other"), 0);
    return true;
}

// The words under a start entry are the field's own, from the counts the phone sends, with a
// singular for one. A blank lift is named from the field's strings. An entry with no counts keeps
// the phone's text.
(:test)
function aStartEntryIsWordedFromItsCountsInTheFieldsOwnStrings(logger as Logger) as Boolean {
    var starts = new Starts();
    starts.take({ "k" => "starts", "v" => 1, "entries" => [
        ["blank", "", "Empty", ""],
        ["workout", "w-1", "Pull day", "1 exercises, 1 sets", 1, 1],
        ["workout", "w-2", "Push day", "3 exercises, 9 sets", 3, 9],
        ["activity", "a-1", "Row", "1 times", 1],
        ["activity", "a-2", "Squat", "4 times", 4],
        ["activity", "a-3", "Press", "2 times"]] });
    var entries = starts.entries;
    Test.assertEqual(Starts.nameOf(entries[0] as Array), WatchUi.loadResource(Rez.Strings.StartEmpty));
    Test.assertEqual(Starts.nameOf(entries[1] as Array), "Pull day");
    Test.assertEqual(Starts.detailOf(entries[1] as Array),
        Lang.format(WatchUi.loadResource(Rez.Strings.ExercisesOne) as String, [1]) + ", " +
        Lang.format(WatchUi.loadResource(Rez.Strings.SetsOne) as String, [1]));
    Test.assertEqual(Starts.detailOf(entries[2] as Array),
        Lang.format(WatchUi.loadResource(Rez.Strings.ExercisesMany) as String, [3]) + ", " +
        Lang.format(WatchUi.loadResource(Rez.Strings.SetsMany) as String, [9]));
    Test.assertEqual(Starts.detailOf(entries[3] as Array),
        Lang.format(WatchUi.loadResource(Rez.Strings.TimesOne) as String, [1]));
    Test.assertEqual(Starts.detailOf(entries[4] as Array),
        Lang.format(WatchUi.loadResource(Rez.Strings.TimesMany) as String, [4]));
    Test.assertEqual(Starts.detailOf(entries[5] as Array), "2 times");
    return true;
}

(:test)
function aStartListSkipsEntriesItCannotRead(logger as Logger) as Boolean {
    var starts = new Starts();
    starts.take({ "k" => "starts", "v" => 1, "entries" => [["blank", "", "Blank"], 5,
        ["activity", "a-1", "Legs", null]] });
    Test.assertEqual(starts.entries.size(), 1);
    Test.assertEqual((starts.entries[0] as Array)[Starts.START_DETAIL], "");
    return true;
}

// Every line of the rest screen keeps its own band, on each font it may draw with. The fonts are
// the product's own, so the simulator run for each product checks that product's heights.
(:test)
function restLinesNeverOverlapOnAnyFontTheProductHas(logger as Logger) as Boolean {
    var settings = System.getDeviceSettings();
    var size = settings.screenWidth < settings.screenHeight ? settings.screenWidth : settings.screenHeight;
    var names = [Graphics.FONT_SMALL, Graphics.FONT_TINY, Graphics.FONT_XTINY];
    var targets = [Graphics.FONT_MEDIUM, Graphics.FONT_SMALL, Graphics.FONT_TINY];
    var last = Graphics.FONT_XTINY;
    var heights = [Graphics.getFontHeight(names[0]), Graphics.getFontHeight(targets[0]),
        Graphics.getFontHeight(last), Graphics.getFontHeight(last), Graphics.getFontHeight(last),
        Graphics.getFontHeight(last)];
    var centres = Face.restStack(size, Graphics.getFontHeight(Graphics.FONT_NUMBER_MEDIUM), heights);
    Test.assert(centres.size() >= 2);
    for (var n = 0; n < names.size(); n++) {
        for (var t = 0; t < targets.size(); t++) {
            var drawn = [names[n], targets[t], last, last, last, last];
            var above = 0;
            for (var i = 0; i < centres.size(); i++) {
                var h = Graphics.getFontHeight(drawn[i]);
                var top = (centres[i] as Number) - h / 2;
                Test.assert(top > above);
                above = top + h;
                Test.assert(above <= size);
            }
        }
    }
    return true;
}

(:test)
function emptyLastTimeReadsAsAbsent(logger as Logger) as Boolean {
    Test.assert(!Lift.hasLast([0, 0, "Row", "", "8 × 31 kg", 30, 1, 2, "", []]));
    Test.assert(!Lift.hasLast([0, 0, "Row", null, "8 × 31 kg", 30, 1, 2, null]));
    Test.assert(Lift.hasLast([0, 0, "Row", "", "8 × 31 kg", 30, 1, 2, "8 × 30 kg", []]));
    return true;
}

(:test)
function aHelloNamesThePlanTheFieldHolds(logger as Logger) as Boolean {
    var kept = liftWith(rowThenBench());
    var restored = new Lift();
    restored.restore(kept.keep());
    var hello = restored.hello("1.1.0");
    Test.assertEqual(hello["k"], "hello");
    Test.assertEqual(hello["v"], 1);
    Test.assertEqual(hello["app"], "1.1.0");
    Test.assertEqual(hello["id"], "lift-1");
    Test.assertEqual(hello["rev"], 1);
    return true;
}

(:test)
function aHelloWithNoPlanNamesNone(logger as Logger) as Boolean {
    var hello = new Lift().hello("1.1.0");
    Test.assertEqual(hello["k"], "hello");
    Test.assertEqual(hello["app"], "1.1.0");
    Test.assert(!hello.hasKey("id"));
    Test.assert(!hello.hasKey("rev"));
    return true;
}

(:test)
function takingTheLastPartOfAPlanYieldsAHelloNamingIt(logger as Logger) as Boolean {
    var sets = rowThenBench();
    var lift = new Lift();
    Test.assert(!lift.takePlan(planMessage("lift-1", 2, 0, 2, 0, 1, sets.slice(0, 2))));
    Test.assert(!lift.hello("1.1.0").hasKey("id"));
    Test.assert(lift.takePlan(planMessage("lift-1", 2, 1, 2, 0, 1, sets.slice(2, null))));
    var hello = lift.hello("1.1.0");
    Test.assertEqual(hello["id"], "lift-1");
    Test.assertEqual(hello["rev"], 2);
    return true;
}

(:test)
function everyPlanTheEngineSendsIsTaken(logger as Logger) as Boolean {
    var lift = new Lift();
    Test.assert(lift.takePlan(wire(Rez.JsonData.WirePlanBodyweight)));
    Test.assertEqual(lift.sets.size(), 1);
    Test.assert(!Lift.hasLast(lift.sets[0] as Array));
    Test.assert(lift.takePlan(wire(Rez.JsonData.WirePlanWeights)) == false);
    var heavier = wire(Rez.JsonData.WirePlanWeights);
    heavier["id"] = "lift-2";
    Test.assert(lift.takePlan(heavier));
    Test.assert(lift.weightChoices(0) != null);
    return true;
}

(:test)
function aPlanSentInTwoPartsIsUsedOnceBothAreIn(logger as Logger) as Boolean {
    var lift = new Lift();
    Test.assert(!lift.takePlan(wire(Rez.JsonData.WirePlanPart1)));
    Test.assert(!lift.hasPlan());
    Test.assert(lift.takePlan(wire(Rez.JsonData.WirePlanPart0)));
    Test.assert(lift.hasPlan());
    return true;
}

(:test)
function everyPlaceTheEngineSendsMovesTheWatch(logger as Logger) as Boolean {
    var places = [Rez.JsonData.WirePlaceWork, Rez.JsonData.WirePlaceRest, Rez.JsonData.WirePlaceEnd];
    for (var i = 0; i < places.size(); i++) {
        var lift = new Lift();
        Test.assert(!lift.takePlan(wire(Rez.JsonData.WirePlanPart1)));
        Test.assert(lift.takePlan(wire(Rez.JsonData.WirePlanPart0)));
        Test.assert(lift.takePlace(wire(places[i])));
    }
    return true;
}

(:test)
function theWorkingScreenCountsTheLiftAndListsThreeSetsAhead(logger as Logger) as Boolean {
    var lift = fourthOfTwelve();
    var rows = new Face().setRows(lift) as Array;
    Test.assert(new Face().setLine(lift).find("3/12") != null);
    Test.assert(hasRow(rows, "Lift 4", " 9 × 20 kg"));
    Test.assert(hasRow(rows, "Lift 5", " 10 × 20 kg"));
    Test.assert(hasRow(rows, "Lift 6", " 11 × 20 kg"));
    Test.assert(!hasRow(rows, "Lift 7", " 12 × 20 kg"));
    Test.assertEqual(rows.size(), 3);
    return true;
}

(:test)
function theWorkingScreenShowsFewerAheadAtTheEndOfThePlan(logger as Logger) as Boolean {
    var lift = liftWith(twelveSets());
    for (var press = 0; press < 22; press++) { lift.forward(100 + press, 0); }
    Test.assertEqual(lift.index, 11);
    Test.assert(new Face().setLine(lift).find("11/12") != null);
    Test.assertEqual(new Face().setRows(lift).size(), 0);
    return true;
}

// The working screen keeps two sets ahead on each product's own fonts when the set in hand has a
// last time, which is the case that dropped them: the count and the last time took the rows first.
// The rows checked are the ones `stack` keeps for the face, so the simulator run for each product
// checks that product's heights.
(:test)
function theWorkingScreenKeepsTwoSetsAheadWhenTheSetHasALastTime(logger as Logger) as Boolean {
    var settings = System.getDeviceSettings();
    var size = settings.screenWidth < settings.screenHeight ? settings.screenWidth : settings.screenHeight;
    var lift = liftWith(twelveSetsWithLast("8 × 19 kg"));
    for (var press = 0; press < 6; press++) { lift.forward(100 + press, 0); }
    Test.assertEqual(lift.index, 3);
    Test.assert(!lift.resting);
    var rows = new Face().setRows(lift) as Array;
    var heights = [];
    for (var r = 0; r < rows.size(); r++) {
        heights.add(Graphics.getFontHeight(((rows[r] as Array)[3] as Array)[0]));
    }
    var centres = Face.setStack(size, Graphics.getFontHeight(Graphics.FONT_TINY), heights);
    var shown = [];
    for (var k = 0; k < centres.size(); k++) { shown.add(rows[k]); }
    Test.assert(hasRow(shown, "Lift 4", " 9 × 20 kg"));
    Test.assert(hasRow(shown, "Lift 5", " 10 × 20 kg"));
    return true;
}

(:test)
function theRestScreenCountsTheLiftToo(logger as Logger) as Boolean {
    var lift = fourthOfTwelve();
    lift.forward(200, 0);
    Test.assert(lift.resting);
    var rows = new Face().restRows(lift, 210) as Array;
    var label = rows[0] as Array;
    Test.assert((label[0] as String).find("4/12") != null);
    return true;
}

// The working screen's rows stack under the set-of line, none over another and none past the foot
// of the face, on each font the set in hand may be drawn with.
(:test)
function workingLinesNeverOverlapOnAnyFontTheProductHas(logger as Logger) as Boolean {
    var settings = System.getDeviceSettings();
    var size = settings.screenWidth < settings.screenHeight ? settings.screenWidth : settings.screenHeight;
    var line = Graphics.getFontHeight(Graphics.FONT_TINY);
    var small = Graphics.getFontHeight(Graphics.FONT_XTINY);
    var centres = Face.setStack(size, line, [small, small, small, small, small]);
    Test.assert(centres.size() >= 1);
    var above = (size * 0.61).toNumber() + line / 2;
    for (var i = 0; i < centres.size(); i++) {
        var top = (centres[i] as Number) - small / 2;
        Test.assert(top > above);
        above = top + small;
        Test.assert(above <= size * 92 / 100);
    }
    return true;
}

(:test)
function aPlaceAddressedToAnotherScreenPutsTheWatchBackAfterAnUndo(logger as Logger) as Boolean {
    var lift = liftWith(twelveSets());
    lift.forward(100, 0);
    Test.assertEqual(1, lift.index);
    Test.assert(lift.resting);

    Test.assert(lift.takePlace({ "k" => "place", "v" => 1, "to" => "list", "id" => "lift-1", "rev" => 1,
        "q" => 1, "p" => 1, "e" => 0, "s" => 0, "rest" => 0, "r" => 0, "left" => 0 }));
    Test.assertEqual(0, lift.index);
    Test.assert(!lift.resting);
    Test.assertEqual(0, lift.doneCount());

    lift.forward(110, 0);
    lift.forward(120, 0);
    Test.assertEqual(1, lift.doneCount());
    Test.assertEqual(1, lift.index);
    Test.assert(!lift.resting);
    return true;
}

(:test)
function aLiftLeftStoppedByTheTimerResetHoldsNoLiftAtTheNextStart(logger as Logger) as Boolean {
    var lift = liftWith(twelveSets());
    lift.forward(100, 0);
    var made = lift.made;
    lift.settle();
    Test.assertEqual(made, lift.made);
    Test.assert(!lift.live());
    var next = new Lift();
    next.restore(lift.keep());
    Test.assert(next.id == null);
    Test.assert(!next.live());
    return true;
}

(:test)
function theRoleComesFromTheSport(logger as Logger) as Boolean {
    Test.assertEqual(Lift.ROLE_SECTIONS, Lift.role(Activity.SPORT_RUNNING, Activity.SUB_SPORT_GENERIC));
    Test.assertEqual(Lift.ROLE_LIFT, Lift.role(Activity.SPORT_TRAINING, Activity.SUB_SPORT_STRENGTH_TRAINING));
    Test.assertEqual(Lift.ROLE_LIFT, Lift.role(Activity.SPORT_FITNESS_EQUIPMENT, null));
    Test.assertEqual(Lift.ROLE_LIFT, Lift.role(Activity.SPORT_GENERIC, null));
    Test.assertEqual(Lift.ROLE_LIFT, Lift.role(62, null));
    Test.assertEqual(Lift.ROLE_LIFT, Lift.role(null, null));
    Test.assertEqual(Lift.ROLE_NONE, Lift.role(Activity.SPORT_SWIMMING, null));
    Test.assertEqual(Lift.ROLE_SECTIONS, Lift.role(Activity.SPORT_CYCLING, null));
    Test.assertEqual(Lift.ROLE_NONE, Lift.role(Activity.SPORT_HIKING, null));
    Test.assertEqual("lift", Lift.roleName(Lift.ROLE_LIFT));
    Test.assertEqual("sections", Lift.roleName(Lift.ROLE_SECTIONS));
    Test.assertEqual("none", Lift.roleName(Lift.ROLE_NONE));
    return true;
}

// The rest screen's last-time line, the figure of the set it names, in every room the face may give
// it. A figure and its unit are never cut: the line shows whole, or its figure alone, or nothing.
(:test)
function aLastTimeNeverCutsItsFigure(logger as Logger) as Boolean {
    var lift = liftWith(twelveSetsWithLast("8 × 28.5 kg"));
    lift.forward(100, 0);
    var row = lastTimeRowOf(new Face().restRows(lift, 110) as Array);
    var gauge = new FixedMeasure(6);
    for (var room = 0; room <= 200; room++) {
        var fit = Face.rowFit(gauge, row, room);
        if (fit != null) {
            var shown = (fit as Array)[0] as String;
            Test.assert(shown.find("…") == null);
            Test.assert(shown.find("8 × 28.5 kg") != null);
        }
    }
    return true;
}

// The words go before the figure does, and the line goes before the figure: the whole line at the
// width it needs, the figure alone just under that, and nothing under the figure's own width.
(:test)
function aLastTimeDropsItsWordsBeforeItsFigure(logger as Logger) as Boolean {
    var lift = liftWith(twelveSetsWithLast("8 × 28.5 kg"));
    lift.forward(100, 0);
    var row = lastTimeRowOf(new Face().restRows(lift, 110) as Array);
    var whole = Lang.format(new Face().text(Rez.Strings.LastTime), ["8 × 28.5 kg"]);
    var gauge = new FixedMeasure(6);
    var wholeWidth = gauge.width(whole, Graphics.FONT_XTINY);
    var figureWidth = gauge.width("8 × 28.5 kg", Graphics.FONT_XTINY);
    Test.assertEqual((Face.rowFit(gauge, row, wholeWidth) as Array)[0], whole);
    Test.assertEqual((Face.rowFit(gauge, row, wholeWidth - 1) as Array)[0], "8 × 28.5 kg");
    Test.assertEqual((Face.rowFit(gauge, row, figureWidth) as Array)[0], "8 × 28.5 kg");
    Test.assert(Face.rowFit(gauge, row, figureWidth - 1) == null);
    return true;
}

// The row of the last-time line in a stack of rows, found by its whole text.
function lastTimeRowOf(rows as Array) as Array {
    var whole = Lang.format(new Face().text(Rez.Strings.LastTime), ["8 × 28.5 kg"]);
    for (var i = 0; i < rows.size(); i++) {
        var row = rows[i] as Array;
        if (whole.equals(row[0])) { return row; }
    }
    Test.assert(false);
    return [];
}

// A measure in which every character takes the same width, so a test can say where a line stops
// fitting. The face measures with its Dc, which a test cannot make.
class FixedMeasure extends Measure {
    var mWidth as Number;

    function initialize(width as Number) {
        Measure.initialize();
        mWidth = width;
    }

    function width(text as String, font as Graphics.FontType) as Number {
        return text.length() * mWidth;
    }
}

(:test)
function theSharedMarkAndItsCountLieInsideTheGlass(logger as Logger) as Boolean {
    var top = WatchUi.DataField.OBSCURE_TOP | WatchUi.DataField.OBSCURE_LEFT | WatchUi.DataField.OBSCURE_RIGHT;
    // The top of two fields and of three on a face of 260, and the bottom of three.
    var fields = [[260, 129, top], [260, 82, top],
        [260, 82, WatchUi.DataField.OBSCURE_BOTTOM | WatchUi.DataField.OBSCURE_LEFT | WatchUi.DataField.OBSCURE_RIGHT]];
    for (var i = 0; i < fields.size(); i++) {
        var field = fields[i] as Array;
        var w = field[0] as Number;
        var h = field[1] as Number;
        var flags = field[2] as Number;
        var placed = Face.sharedMark(w, h, 260, flags);
        var mark = placed[1] as Number;
        var glass = Face.glass(w, h, 260, flags, h / 2, mark / 2);
        // The phone, and the room its count takes after it, end inside the glass.
        Test.assert((placed[2] as Number) <= (glass[1] as Number));
        Test.assert((placed[0] as Number) - mark * 3 / 10 >= (glass[0] as Number));
        // Each line is no wider than the glass at its row, and clear of the mark.
        var rows = [h * 3 / 10, h / 2, h * 7 / 10];
        for (var r = 0; r < rows.size(); r++) {
            var y = rows[r] as Number;
            var room = Face.sharedRoom(w, h, 260, flags, y, 10);
            var span = Face.glass(w, h, 260, flags, y, 10);
            Test.assert(room <= ((span[1] as Number) - (span[0] as Number)));
            Test.assert(w / 2 + room / 2 <= (placed[0] as Number) - mark * 3 / 10);
        }
    }
    // The top of two fields: the mark's right edge was 251 against a glass ending at 242.
    var two = Face.sharedMark(260, 129, 260, top);
    Test.assert((two[2] as Number) <= 242);
    return true;
}

function runStateOf(kind as String) as Dictionary {
    var shown = { "k" => kind, "name" => "Lake path", "time" => 185.0, "gap" => -3.4, "frac" => 0.4 };
    if (kind.equals("paused")) {
        shown["k"] = "on";
    } else if (kind.equals("first")) {
        shown["k"] = "on";
        shown["gap"] = null;
    } else if (kind.equals("off")) {
        shown["gap"] = null;
    } else if (kind.equals("finish")) {
        shown["frac"] = 1.0;
        shown["best"] = 1.2;
        shown["last"] = -0.8;
    }
    if (kind.equals("ready") || kind.equals("last")) {
        return RunScreen.state(null, 24, true, kind.equals("last") ? "Lake path" : null, 252.0, 1766000000, 1766600000, false);
    }
    if (kind.equals("gps")) { return RunScreen.state(null, 24, false, null, 0.0, 0, 1766600000, false); }
    if (kind.equals("none")) { return RunScreen.state(null, 0, false, null, 0.0, 0, 1766600000, false); }
    return RunScreen.state(shown, 24, true, null, 0.0, 0, 1766600000, kind.equals("paused"));
}

// Every run state has the same five rows, each at the same height, none overlapping another or
// crossing the ring. The fonts are the product's own, so each product's run checks its heights.
(:test)
function everyRunStateKeepsItsRowsAtTheSameHeightsClearOfTheRing(logger as Logger) as Boolean {
    var settings = System.getDeviceSettings();
    var size = settings.screenWidth < settings.screenHeight ? settings.screenWidth : settings.screenHeight;
    var centres = RunScreen.centres(size);
    Test.assertEqual(centres.size(), RunScreen.SLOTS);
    var pen = size / 40 < 4 ? 4 : size / 40;
    var above = 0;
    for (var i = 0; i < RunScreen.SLOTS; i++) {
        var band = Graphics.getFontHeight((RunScreen.BANDS[i] as Array)[0]);
        var top = (centres[i] as Number) - band / 2;
        Test.assertMessage(top > above, "slot " + i + " starts at " + top + " under " + above);
        above = top + band;
        Test.assert(above <= size - pen);
        Test.assert(RunScreen.room(size, centres[i] as Number, band / 2, pen) > size / 3);
    }
    var bitmap = Graphics.createBufferedBitmap({ :width => size, :height => size }).get() as BufferedBitmap;
    var measure = new DcMeasure(bitmap.getDc());
    var kinds = ["on", "first", "off", "finish", "paused", "ready", "last", "gps", "none"];
    var screen = new RunScreen();
    for (var k = 0; k < kinds.size(); k++) {
        var rows = screen.rows(runStateOf(kinds[k] as String));
        Test.assertEqual(rows.size(), RunScreen.SLOTS + 1);
        for (var i = 0; i < RunScreen.SLOTS; i++) {
            var row = rows[i + 1] as Array;
            var fonts = row[RunScreen.ROW_FONTS] as Array;
            var band = Graphics.getFontHeight((RunScreen.BANDS[i] as Array)[0]);
            for (var f = 0; f < fonts.size(); f++) {
                Test.assertMessage(Graphics.getFontHeight(fonts[f]) <= band, kinds[k] + " slot " + i + " font " + f);
            }
            var text = row[RunScreen.ROW_TEXT] as String;
            // A section's name may be cut to fit, its figures and words may not.
            if (text.length() == 0 || i == 0) { continue; }
            var room = RunScreen.room(size, centres[i] as Number, band / 2, pen);
            var shown = RunScreen.fit(measure, row, room);
            Test.assertMessage((shown[0] as String).equals(text), kinds[k] + " slot " + i + " cut to " + shown[0]);
        }
    }
    return true;
}

(:test)
function theRunStatesSayWhatTheAthleteNeedsAndNothingMore(logger as Logger) as Boolean {
    var screen = new RunScreen();
    var on = screen.rows(runStateOf("on"));
    Test.assertEqual((on[1] as Array)[RunScreen.ROW_TEXT], "Lake path");
    Test.assertEqual((on[2] as Array)[RunScreen.ROW_TEXT], "3:05");
    Test.assertEqual((on[3] as Array)[RunScreen.ROW_TEXT], "-3.4 s");
    // No best means no gap figure, and a section off its line has a blank gap.
    var first = screen.rows(runStateOf("first"));
    Test.assertEqual((first[3] as Array)[RunScreen.ROW_TEXT], "First time");
    Test.assertEqual((screen.rows(runStateOf("off"))[3] as Array)[RunScreen.ROW_TEXT], "");
    // A pause shows in the head and leaves the clock row alone.
    var paused = screen.rows(runStateOf("paused"));
    Test.assertEqual((paused[0] as Array)[RunScreen.ROW_TEXT], "Paused");
    Test.assertEqual((paused[2] as Array)[RunScreen.ROW_TEXT], "3:05");
    var done = screen.rows(runStateOf("finish"));
    Test.assertEqual((done[0] as Array)[RunScreen.ROW_TEXT], "Done");
    Test.assertEqual((done[3] as Array)[RunScreen.ROW_TEXT], "+1.2 s");
    // No fix is the GPS line, and with no sections the phone is where to look.
    Test.assertEqual((screen.rows(runStateOf("gps"))[2] as Array)[RunScreen.ROW_TEXT], "Waiting for GPS");
    var none = screen.rows(runStateOf("none"));
    Test.assertEqual((none[2] as Array)[RunScreen.ROW_TEXT], "No sections yet");
    Test.assertEqual((none[3] as Array)[RunScreen.ROW_TEXT], "Open Veloq on phone");
    // Ready says how many are held, the true count, and how the last run went once there was one.
    var ready = screen.rows(runStateOf("ready"));
    Test.assertEqual((ready[2] as Array)[RunScreen.ROW_TEXT], "24 sections ready");
    Test.assertEqual((ready[3] as Array)[RunScreen.ROW_TEXT], "");
    var last = screen.rows(runStateOf("last"));
    Test.assertEqual((last[3] as Array)[RunScreen.ROW_TEXT], "Last 4:12");
    Test.assertEqual((last[4] as Array)[RunScreen.ROW_TEXT], "Lake path");
    return true;
}

(:test)
function aFinishHoldsTenSecondsThenReadsAsLast(logger as Logger) as Boolean {
    var run = new FollowRun(Rez.JsonData.FollowThrough);
    var at = 240;
    var held = run.screenAt(at);
    while ((held == null || !"finish".equals(held["k"])) && at < 300) {
        at += 1;
        held = run.screenAt(at);
    }
    Test.assertEqual((held as Dictionary)["k"], "finish");
    var follow = run.follow;
    var screen = new RunScreen();
    var during = RunScreen.state(held, 1, true, follow.lastName, follow.lastTime, 0, 1766600000, false);
    Test.assertEqual(during["k"], "finish");
    // 250 s against a best of 300.
    Test.assertEqual((screen.rows(during)[3] as Array)[RunScreen.ROW_TEXT], "-50 s");
    Test.assertEqual((screen.rows(during)[2] as Array)[RunScreen.ROW_TEXT], "4:10");
    // Five seconds on it is still held, and ten after it, it is gone and the time is the last.
    Test.assertEqual((run.screenAt(at + 5) as Dictionary)["k"], "finish");
    var after = RunScreen.state(run.screenAt(at + 11), 1, true, follow.lastName, follow.lastTime, 0, 1766600000, false);
    Test.assertEqual(after["k"], "ready");
    var rows = screen.rows(after);
    Test.assertEqual((rows[3] as Array)[RunScreen.ROW_TEXT], "Last 4:10");
    Test.assertEqual((rows[4] as Array)[RunScreen.ROW_TEXT], "Lake path");
    return true;
}

(:test)
function aSectionWithNoBestGivesNoGapOnTheLineOrAtTheFinish(logger as Logger) as Boolean {
    var run = new FollowRun(Rez.JsonData.FollowThrough);
    // The held section has no best and no last time.
    var line = run.follow.lines[0];
    var record = line.record(false);
    for (var i = 1; i < 7; i++) { line.data[record + i] = 0; }
    var on = run.screenAt(150) as Dictionary;
    Test.assertEqual(on["k"], "on");
    Test.assert(on["gap"] == null);
    var at = 240;
    var done = run.screenAt(at);
    while ((done == null || !"finish".equals(done["k"])) && at < 300) {
        at += 1;
        done = run.screenAt(at);
    }
    Test.assertEqual((done as Dictionary)["k"], "finish");
    Test.assert(done["best"] == null);
    Test.assert(done["last"] == null);
    Test.assert(about(done["frac"], 1.0, 0.001));
    Test.assert(about(on["frac"], 0.5, 0.1));
    return true;
}

// The field buzzes when a place takes the watch from working into a rest, and reads that from the
// rest flag before and after. A resend finds the rest already running.
(:test)
function aPlaceThatStartsARestIsTheOnlyOneThatChangesTheRestFlag(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    var place = { "k" => "place", "v" => 1, "id" => "lift-1", "rev" => 1, "at" => 500,
        "q" => 1, "p" => 4, "e" => 1, "s" => 0, "rest" => 1, "rs" => 480, "r" => 90, "left" => 70 };
    Test.assert(!lift.resting);
    Test.assert(lift.takePlace(place));
    Test.assert(lift.resting);
    var wasResting = lift.resting;
    lift.takePlace(place);
    Test.assert(wasResting && lift.resting);
    return true;
}

(:test)
function aTimedRestKeepsCountingPastZeroAndNamesTheButton(logger as Logger) as Boolean {
    var face = new Face();
    var lift = liftWith(rowThenBench());
    lift.forward(100, 0);
    lift.takePlace({ "k" => "place", "v" => 1, "id" => "lift-1", "rev" => 1, "at" => 500,
        "q" => 1, "p" => 4, "e" => 1, "s" => 0, "rest" => 1, "rs" => 480, "r" => 90, "left" => 70 });
    Test.assertEqual(lift.restEnd, 570);
    Test.assertEqual(face.restClock(lift, 560), "0:10");
    Test.assertEqual(lift.restOver(560), 0);
    Test.assertEqual(lift.restOver(575), 5);
    Test.assertEqual(face.restClock(lift, 575), "+0:05");
    Test.assert(!hasRow(face.restRows(lift, 560), face.text(Rez.Strings.LapStarts), ""));
    Test.assert(hasRow(face.restRows(lift, 575), face.text(Rez.Strings.LapStarts), ""));
    return true;
}

(:test)
function oneExerciseShowsOneCountAndSeveralShowTheCountInWords(logger as Logger) as Boolean {
    var face = new Face();
    var single = liftWith([wireRow(0, 0, "Squat", "", "5 × 60 kg", 60, 1, 3, "", []),
        wireRow(0, 1, "Squat", "", "5 × 60 kg", 60, 2, 3, "", []),
        wireRow(0, 2, "Squat", "", "5 × 60 kg", 60, 3, 3, "", [])]);
    single.forward(100, 0);
    single.forward(200, 0);
    Test.assertEqual(single.exercises(), 1);
    Test.assertEqual(face.countRows(single).size(), 0);
    Test.assertEqual(face.setLine(single).find("/"), null);
    var many = fourthOfTwelve();
    Test.assertEqual(many.exercises(), 12);
    var rows = face.countRows(many);
    Test.assertEqual(rows.size(), 1);
    Test.assertEqual((rows[0] as Array)[0], "3 of 12 done");
    Test.assertEqual(face.setLine(many).find("/"), null);
    return true;
}

// Every line a waiting or ended screen can draw fits whole in the face's chord on this product, in
// the language the simulator runs, at the heights the screen puts them.
(:test)
function everyWaitingAndEndedLineFitsItsPlaceUncut(logger as Logger) as Boolean {
    var settings = System.getDeviceSettings();
    var size = settings.screenWidth < settings.screenHeight ? settings.screenWidth : settings.screenHeight;
    var face = new Face();
    face.mSize = size;
    face.mPen = size / 40 < 4 ? 4 : size / 40;
    var dc = (Graphics.createBufferedBitmap({ :width => size, :height => size }).get() as BufferedBitmap).getDc();
    var measure = new DcMeasure(dc);
    var main = [Rez.Strings.Waiting, Rez.Strings.Over, Rez.Strings.PhoneAway, Rez.Strings.OpenVeloq,
        Rez.Strings.Starting, Rez.Strings.NoAnswer, Rez.Strings.UpdateField, Rez.Strings.NoSets];
    var hints = [Rez.Strings.WaitingHint, Rez.Strings.PhoneAwayHint, Rez.Strings.NoAnswerHint,
        Rez.Strings.UpdateFieldHint, Rez.Strings.SaveHint];
    for (var i = 0; i < main.size(); i++) {
        var fonts = [Graphics.FONT_SMALL, Graphics.FONT_TINY, Graphics.FONT_XTINY];
        var value = face.text(main[i] as ResourceId);
        var y = (size * 0.44).toNumber();
        var shown = Face.fitWhole(measure, value, fonts, face.roomAt(dc, y, fonts[0]));
        Test.assertMessage(value.equals(shown[0]), "line " + i + " cut to " + shown[0]);
    }
    var done = face.text(Rez.Strings.AllDone);
    var finish = Face.fitWhole(measure, done, [Graphics.FONT_SMALL, Graphics.FONT_TINY, Graphics.FONT_XTINY],
        face.roomAt(dc, (size * 0.27).toNumber(), Graphics.FONT_SMALL));
    Test.assertMessage(done.equals(finish[0]), "finish cut to " + finish[0]);
    for (var i = 0; i < hints.size(); i++) {
        var fonts = [Graphics.FONT_XTINY];
        var value = face.text(hints[i] as ResourceId);
        var y = (size * 0.6).toNumber();
        var shown = Face.fitWhole(measure, value, fonts, face.roomAt(dc, y, fonts[0]));
        Test.assertMessage(value.equals(shown[0]), "hint " + i + " cut to " + shown[0]);
    }
    return true;
}

(:test)
function lapsWithNoPlanWaitAsLooseLapsUnderTheActivityStart(logger as Logger) as Boolean {
    var loose = new Loose();
    Test.assert(loose.add(1000, 100));
    Test.assert(loose.add(1060, 160));
    Test.assertEqual(loose.size(), 2);
    Test.assertEqual(loose.started, 900);
    var again = new Loose();
    again.restore(loose.keep());
    Test.assertEqual(again.size(), 2);
    Test.assertEqual(again.started, 900);
    return true;
}

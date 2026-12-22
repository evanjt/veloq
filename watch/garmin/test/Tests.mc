import Toybox.Lang;
import Toybox.Test;

// A plan message as the phone sends it: each set is [exercise, set, name, side, target, rest,
// place, of, last time].
function planMessage(id as String, rev as Number, part as Number, parts as Number, q as Number,
        p as Number, sets as Array) as Dictionary {
    return { "k" => "plan", "v" => 1, "id" => id, "rev" => rev, "at" => 1000, "q" => q, "p" => p,
        "part" => part, "parts" => parts, "sets" => sets };
}

function rowThenBench() as Array {
    return [
        [0, 0, "Row", "left", "8 × 31 kg", 30, 1, 2, "8 × 30 kg"],
        [0, 1, "Row", "right", "8 × 31 kg", 60, 2, 2, null],
        [1, 0, "Bench", null, "10 × 40 kg", 0, 1, 1, null]
    ];
}

function liftWith(sets as Array) as Lift {
    var lift = new Lift();
    lift.takePlan(planMessage("lift-1", 1, 0, 1, 0, 1, sets));
    return lift;
}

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
    var lift = liftWith([[0, 0, "Squat", null, "5 × 60 kg", 0, 1, 2, null],
        [0, 1, "Squat", null, "5 × 60 kg", 0, 2, 2, null]]);
    lift.forward(100, 0);
    Test.assert(lift.resting);
    Test.assertEqual(lift.restEnd, 0);
    Test.assertEqual(lift.restLeft(130), 0);
    Test.assertEqual(lift.restSoFar(130), 30);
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
    Test.assert(lift.reps(6, 50) == null);
    lift.forward(100, 0);
    var reps = lift.reps(6, 110) as Array;
    Test.assertEqual(reps[Lift.EV_MEANING], "reps");
    Test.assertEqual(reps[Lift.EV_SET], 0);
    Test.assertEqual(reps[Lift.EV_COUNT], 6);
    Test.assertEqual(lift.repsDone(0), 6);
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
    Test.assert(lift.takePlan(planMessage("lift-1", 2, 0, 1, 3, 3, reopened)));
    Test.assertEqual(lift.doneCount(), 1);
    Test.assertEqual(lift.index, 0);
    return true;
}

(:test)
function theLiftSurvivesARestart(logger as Logger) as Boolean {
    var lift = liftWith(rowThenBench());
    lift.forward(100, 0);
    lift.reps(7, 105);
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
    for (var i = 1; i < Outbox.LIMIT; i++) { Test.assert(box.add(lift.reps(1, i) as Array)); }
    var made = lift.made;
    Test.assert(!box.add(lift.reps(2, 9999) as Array));
    lift.unmake();
    Test.assertEqual(lift.made, made);
    return true;
}

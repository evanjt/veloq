import Toybox.Lang;
import Toybox.Test;

(:test)
function aRunOverBothGatesGivesTheSectionTime(logger as Logger) as Boolean {
    var run = new FollowRun(Rez.JsonData.FollowThrough);
    run.play(-1);
    run.check();
    return true;
}

(:test)
function aStopHalfWayCountsInTheSectionTime(logger as Logger) as Boolean {
    var through = new FollowRun(Rez.JsonData.FollowThrough);
    through.play(-1);
    var stop = new FollowRun(Rez.JsonData.FollowStop);
    var standing = stop.screenAt(150) as Dictionary;
    Test.assertEqual(standing["k"], "on");
    stop.play(-1);
    stop.check();
    Test.assert(about(stop.finished() - through.finished(), 40.0, 2.0));
    return true;
}

(:test)
function aDetourStillFinishesAndBlanksTheGapWhileOff(logger as Logger) as Boolean {
    var run = new FollowRun(Rez.JsonData.FollowDetour);
    var off = run.screenAt(200) as Dictionary;
    Test.assertEqual(off["k"], "off");
    Test.assertEqual(off["name"], "Lake path");
    Test.assert(about(off["time"], 175.0, 2.0));
    Test.assert(off["gap"] == null);
    var back = run.screenAt(260) as Dictionary;
    Test.assertEqual(back["k"], "on");
    Test.assert(back["gap"] != null);
    run.play(-1);
    run.check();
    return true;
}

(:test)
function aReJoinThatSkipsATenthOfTheLineIsNotTakenBack(logger as Logger) as Boolean {
    var run = new FollowRun(Rez.JsonData.FollowShortcut);
    // Past the end gate, 345 s, and still off the line: no finish is shown.
    Test.assertEqual((run.screenAt(360) as Dictionary)["k"], "off");
    // Let go REJOIN_S after it left the line, at 122 s.
    Test.assert(run.screenAt(430) == null);
    run.play(-1);
    run.check();
    Test.assertEqual(run.finished(), -1.0);
    return true;
}

(:test)
function aTrackBesideTheLineStartsNothing(logger as Logger) as Boolean {
    var run = new FollowRun(Rez.JsonData.FollowAside);
    Test.assert(run.screenAt(150) == null);
    run.play(-1);
    run.check();
    return true;
}

(:test)
function aReverseRunIsTimedAgainstTheReverseBest(logger as Logger) as Boolean {
    var run = new FollowRun(Rez.JsonData.FollowReverse);
    // Half way, 125 s in: the reverse best was there at 100 s, the forward best at 150 s.
    var half = run.screenAt(150) as Dictionary;
    Test.assertEqual(half["id"], "s-hill");
    Test.assert(about(half["gap"], 25.0, 2.0));
    var done = run.screenAt(280) as Dictionary;
    Test.assertEqual(done["k"], "finish");
    Test.assert(about(done["time"], 250.0, 2.0));
    Test.assert(about(done["best"], 50.0, 2.0));
    Test.assert(about(done["last"], 40.0, 2.0));
    run.play(-1);
    run.check();
    return true;
}

(:test)
function aShortSectionInsideALongOneShowsAndTheLongOneReturns(logger as Logger) as Boolean {
    var run = new FollowRun(Rez.JsonData.FollowNested);
    // 50 m into the short one, not yet shown.
    Test.assertEqual((run.screenAt(230) as Dictionary)["id"], "s-canal");
    // 150 m into the short one, with 1,500 m less left than the long one.
    Test.assertEqual((run.screenAt(250) as Dictionary)["id"], "s-bridge");
    var done = run.screenAt(325) as Dictionary;
    Test.assertEqual(done["k"], "finish");
    Test.assertEqual(done["id"], "s-bridge");
    Test.assert(about(done["best"], -20.0, 2.0));
    var after = run.screenAt(335) as Dictionary;
    Test.assertEqual(after["k"], "on");
    Test.assertEqual(after["id"], "s-canal");
    run.play(-1);
    run.check();
    return true;
}

(:test)
function aSectionIsShownOnlyOnceItsFirst100mAreRun(logger as Logger) as Boolean {
    var run = new FollowRun(Rez.JsonData.FollowThrough);
    // 48 m along.
    Test.assert(run.screenAt(37) == null);
    var shown = run.screenAt(60) as Dictionary;
    Test.assertEqual(shown["id"], "s-lake");
    // The time counts from the gate, crossed at 25 s.
    Test.assert(about(shown["time"], 35.0, 2.0));
    return true;
}

(:test)
function aSectionLeftForGoodIsLetGoAfter300s(logger as Logger) as Boolean {
    var run = new FollowRun(Rez.JsonData.FollowThrough);
    for (var t = 0; t <= 800; t++) {
        if (t <= 125) {
            run.fixAt(t, -100 + 4 * t, 0);
        } else if (t <= 375) {
            run.fixAt(t, 400, 4 * (t - 125));
        } else {
            run.fixAt(t, t % 2 == 0 ? 401 : 399, 1000);
        }
        if (t == 300) { Test.assertEqual((run.follow.screen(300.0) as Dictionary)["k"], "off"); }
        if (t == 460) { Test.assert(run.follow.screen(460.0) == null); }
    }
    var log = run.follow.log as Array;
    Test.assertEqualMessage(log.size(), 3, log.toString());
    Test.assertEqual((log[1] as Array)[0], "off");
    Test.assertEqual((log[2] as Array)[0], "drop");
    var waited = ((log[2] as Array)[3] as Float) - ((log[1] as Array)[3] as Float);
    Test.assert(waited > 300.0 && waited <= 302.0);
    return true;
}

(:test)
function anActivityEndedNearTheEndGateFinishesThere(logger as Logger) as Boolean {
    var run = new FollowRun(Rez.JsonData.FollowThrough);
    // 956 m along, 44 m short of the end gate.
    run.play(264);
    run.follow.end(265.0);
    Test.assert(about(run.finished(), 250.0, 2.0));
    Test.assertEqual((run.follow.screen(266.0) as Dictionary)["k"], "finish");
    return true;
}

(:test)
function anActivityEndedHalfWayFinishesNothing(logger as Logger) as Boolean {
    var run = new FollowRun(Rez.JsonData.FollowThrough);
    run.play(150);
    run.follow.end(151.0);
    Test.assertEqual(run.finished(), -1.0);
    Test.assert(run.follow.screen(152.0) == null);
    return true;
}

(:test)
function aSectionWithNoLineOrNoTimeIsNotFollowed(logger as Logger) as Boolean {
    var follow = new Follow([
        { "id" => "s-none" },
        { "id" => "s-point", "o" => [46.5, 6.5], "p" => [0, 0], "h" => [1, 0, 1, 0],
            "d" => [[0, 10, 10, 0]] },
        { "id" => "s-untimed", "o" => [46.5, 6.5], "p" => [0, 0, 500, 0], "h" => [1, 0, 1, 0], "d" => [] },
        // Three times for a line of two points.
        { "id" => "s-short", "o" => [46.5, 6.5], "p" => [0, 0, 500, 0], "h" => [1, 0, 1, 0],
            "d" => [[0, 10, 10, 0]] },
        "not a section"
    ]);
    Test.assertEqual(follow.lines.size(), 0);
    follow.fix(0.0, 46.5d, 6.5d);
    follow.fix(1.0, 46.50001d, 6.50001d);
    Test.assert(follow.screen(1.0) == null);
    return true;
}

(:test)
function aLongSectionWestAndSouthKeepsItsLengthAndItsClockInBothDirections(logger as Logger) as Boolean {
    // 64 points 600 m apart, 37.8 km, past what a 0.1 m step holds, with 150 s between points.
    var points = [];
    var forward = [0, 5000.0, 4900.0];
    var back = [1, 5100.0, 5000.0];
    for (var i = 0; i < 64; i++) {
        points.add(-600 * i);
        points.add(-(i % 3));
        forward.add(150 * i);
        back.add(150 * i);
    }
    var follow = new Follow([{ "id" => "s-long", "name" => "Long road", "o" => [46.5, 6.5], "p" => points,
        "h" => [-1.0, 0.0, -0.7071, -0.7071], "d" => [forward, back] }]);
    var line = follow.lines[0];
    Test.assert(about(line.length, 37800.0, 4.0));
    Test.assert(about(line.x(63), -37800.0, 1.0));
    Test.assert(about(line.heading(3), -0.7071, 0.0001));
    Test.assert(about(line.time(false, 1), 5000.0, 0.1));
    Test.assert(about(line.time(true, 4), 5000.0, 0.1));
    var there = new Following(line, false);
    var home = new Following(line, true);
    Test.assert(about(there.bestAt(18900.0), 4725.0, 1.0));
    Test.assert(about(there.bestAt(0.0), 0.0, 1.0));
    Test.assert(about(there.bestAt(1000000.0), 9450.0, 1.0));
    // The reverse pass meets the points in its own order, with its own seconds.
    Test.assert(about(home.x(0), -37800.0, 1.0));
    Test.assert(about(home.bestAt(18900.0), 4725.0, 1.0));
    Test.assert(about(home.bestAt(37800.0), 9450.0, 1.0));
    return true;
}

(:test)
function aSectionTimedOnlyOneWayHoldsOnlyThatDirection(logger as Logger) as Boolean {
    var follow = new Follow([{ "id" => "s-back", "name" => "Hill", "o" => [46.5, 6.5],
        "p" => [0, 0, 100, 0, 200, 0], "h" => [1.0, 0.0, 1.0, 0.0], "d" => [[1, 60.0, 64.5, 0, 30.5, 60]] }]);
    var line = follow.lines[0];
    Test.assert(line.record(false) < 0);
    Test.assert(line.record(true) >= 0);
    var back = new Following(line, true);
    Test.assert(about(back.best, 60.0, 0.1));
    Test.assert(about(back.last, 64.5, 0.1));
    // Half a second is held, not rounded to a whole one.
    Test.assert(about(back.bestAt(100.0), 30.5, 0.2));
    return true;
}

// How many announcements a run of fixes makes, each fix [second, east, north] in metres.
function alertsFor(run as FollowRun, fixes as Array) as Number {
    var count = 0;
    for (var i = 0; i < fixes.size(); i++) {
        var f = fixes[i] as Array;
        run.fixAt(f[0] as Number, f[1] as Number, f[2] as Number);
        if (run.follow.takeAlert() != null) { count += 1; }
    }
    return count;
}

// A runner at 4 m/s along the road from `from`, east, on `north`, for `secs` seconds.
function eastward(from as Number, north as Number, secs as Number) as Array {
    var fixes = [];
    for (var t = 0; t <= secs; t++) { fixes.add([t, from + 4 * t, north]); }
    return fixes;
}

(:test)
function aStartHeadedAtFrom60mIsAnnouncedOnce(logger as Logger) as Boolean {
    var run = new FollowRun(Rez.JsonData.FollowThrough);
    // 60 m out to 20 m out, past the 50 m range.
    Test.assertEqual(alertsFor(run, eastward(-60, 0, 10)), 1);
    return true;
}

(:test)
function aStartPassedBy60mToTheSideIsNotAnnounced(logger as Logger) as Boolean {
    var run = new FollowRun(Rez.JsonData.FollowThrough);
    Test.assertEqual(alertsFor(run, eastward(-200, 60, 100)), 0);
    return true;
}

(:test)
function aStartHeadedAwayFromIsNotAnnounced(logger as Logger) as Boolean {
    var run = new FollowRun(Rez.JsonData.FollowThrough);
    var fixes = [];
    for (var t = 0; t <= 10; t++) { fixes.add([t, -20 - 4 * t, 0]); }
    Test.assertEqual(alertsFor(run, fixes), 0);
    return true;
}

(:test)
function twoGates10sApartAreOneAnnouncement(logger as Logger) as Boolean {
    var run = new FollowRun(Rez.JsonData.FollowThrough);
    var at = run.degreesAt(40, 0);
    run.follow.add({ "id" => "s-second", "name" => "Second", "o" => at, "p" => [0, 0, 100, 0, 200, 0],
        "h" => [1.0, 0.0, 1.0, 0.0], "d" => [[0, 60, 70, 0, 30, 60]] });
    // The first gate is in range at 17 s and the second at 27 s.
    Test.assertEqual(alertsFor(run, eastward(-120, 0, 27)), 1);
    return true;
}

(:test)
function standingAtAGateDoesNotRepeatTheAnnouncement(logger as Logger) as Boolean {
    var run = new FollowRun(Rez.JsonData.FollowThrough);
    var fixes = eastward(-60, 0, 5);
    for (var t = 6; t <= 120; t++) { fixes.add([t, -40 + (t % 2) * 2, 0]); }
    Test.assertEqual(alertsFor(run, fixes), 1);
    return true;
}

(:test)
function aStartIsNotAnnouncedWhenAlertsAreOff(logger as Logger) as Boolean {
    var run = new FollowRun(Rez.JsonData.FollowThrough);
    run.follow.alerts = false;
    Test.assertEqual(alertsFor(run, eastward(-60, 0, 10)), 0);
    return true;
}

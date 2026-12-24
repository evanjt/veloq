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
    Test.assertEqual(follow.followings.size(), 0);
    follow.fix(0.0, 46.5d, 6.5d);
    follow.fix(1.0, 46.50001d, 6.50001d);
    Test.assert(follow.screen(1.0) == null);
    return true;
}

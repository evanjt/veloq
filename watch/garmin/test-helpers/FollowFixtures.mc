import Toybox.Lang;
import Toybox.Math;
import Toybox.Test;
import Toybox.WatchUi;

// A made-up run from the shared files under follow/, played through a follower. A file gives each
// section's first point and every fix in metres east and north of its origin, and they are turned
// to degrees here as the watch would hand them over.
class FollowRun {
    var data as Dictionary;
    var follow as Follow;
    var lat0 as Double;
    var lon0 as Double;
    var eastPerDegree as Double;
    // The next fix to play, as an index into the flat list.
    var next as Number = 0;

    function initialize(id as ResourceId) {
        data = WatchUi.loadResource(id) as Dictionary;
        var origin = data["origin"] as Array;
        lat0 = Follow.degrees(origin[0]);
        lon0 = Follow.degrees(origin[1]);
        eastPerDegree = (FollowEarth.METRES_PER_DEGREE * Math.cos(Math.toRadians(lat0))).toDouble();
        var sections = [];
        var held = data["sections"] as Array;
        for (var i = 0; i < held.size(); i++) {
            var section = held[i] as Dictionary;
            var at = section["at"] as Array;
            section["o"] = degreesAt(at[0], at[1]);
            sections.add(section);
        }
        follow = new Follow(sections);
        follow.log = [];
    }

    function degreesAt(east, north) as Array<Double> {
        return [lat0 + Follow.real(north).toDouble() / FollowEarth.METRES_PER_DEGREE,
            lon0 + Follow.real(east).toDouble() / eastPerDegree];
    }

    // One fix of the test's own, at second `t` and metres from the origin.
    function fixAt(t as Number, east as Number, north as Number) as Void {
        var at = degreesAt(east, north);
        follow.fix(t.toFloat(), at[0], at[1]);
    }

    // Plays the file's fixes up to and including second `until`, or all of them for -1.
    function play(until as Number) as Void {
        var fixes = data["fixes"] as Array;
        while (next + 2 < fixes.size()) {
            var t = fixes[next] as Number;
            if (until >= 0 && t > until) { return; }
            fixAt(t, fixes[next + 1] as Number, fixes[next + 2] as Number);
            next += 3;
        }
    }

    // What the screen shows at second `t`, the fixes played to it.
    function screenAt(t as Number) as Dictionary or Null {
        play(t);
        return follow.screen(t.toFloat());
    }

    // The log against the file's events: the same kinds for the same sections and directions in
    // order, and each start and finish within 2 seconds of the run's own.
    function check() as Void {
        var expected = data["events"] as Array;
        var got = follow.log as Array;
        Test.assertEqualMessage(got.size(), expected.size(), "events " + got.toString());
        for (var i = 0; i < expected.size(); i++) {
            var want = expected[i] as Array;
            var event = got[i] as Array;
            Test.assertEqualMessage(event[0], want[0], "event " + i + " of " + got.toString());
            Test.assertEqual(event[1], want[1]);
            Test.assertEqual(event[2], (want[2] as Number) == 1);
            var seconds = Follow.real(want[3]);
            if (seconds >= 0) {
                Test.assertMessage((Follow.real(event[3]) - seconds).abs() <= 2.0,
                    event[0] + " at " + event[3] + ", the run's own " + seconds);
            }
        }
    }

    // The seconds of the logged finish, or -1 when there is none.
    function finished() as Float {
        var got = follow.log as Array;
        for (var i = 0; i < got.size(); i++) {
            var event = got[i] as Array;
            if ("finish".equals(event[0])) { return event[3] as Float; }
        }
        return -1.0;
    }
}

function about(value, want as Float, within as Float) as Boolean {
    return value != null && (Follow.real(value) - want).abs() <= within;
}

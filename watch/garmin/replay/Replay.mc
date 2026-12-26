import Toybox.Activity;
import Toybox.Lang;
import Toybox.System;

// The field as an athlete's watch runs it, holding the sections of a generated package, with
// everything it logs written out. Built only by field.sh run, which plays a recorded run to it.
// Only the sections are put in: the role, the position and the clock all come from the simulator.
function makeField() as LiftField {
    return new ReplayField();
}

class ReplayField extends LiftField {
    // How many of the follower's log lines have been written.
    var mWritten as Number = 0;
    var mLastTick as Number = -1;
    var mSawFix as Boolean = false;

    function initialize() {
        LiftField.initialize();
        var batches = replayBatches();
        for (var i = 0; i < batches.size(); i++) { mSections.take(batches[i] as Dictionary); }
        mStale = true;
        System.println("replay sections=" + mSections.size() + " role=" + mRole);
    }

    // The follower is made again when the store changes, so its log starts again with it.
    function fill() as Void {
        LiftField.fill();
        if (mFollow.log == null) {
            mFollow.log = [];
            mWritten = 0;
        }
    }

    function compute(info as Activity.Info) as Void {
        LiftField.compute(info);
        var at = info.currentLocation;
        if (at != null && !mSawFix) {
            mSawFix = true;
            System.println("replay first fix at " + clock() + " s, accuracy " + info.currentLocationAccuracy);
        }
        var second = clock().toNumber() / 5;
        if (second != mLastTick) {
            mLastTick = second;
            System.println("replay clock=" + clock() + " role=" + mRole + " fixed=" + fixed() + " followed=" + mFollow.followings.size() + " paused=" + Face.paused(mTimerState));
        }
        var log = mFollow.log;
        if (log == null) { return; }
        for (; mWritten < log.size(); mWritten++) {
            var entry = log[mWritten] as Array;
            System.println("follow " + entry[0] + " " + entry[1] + " " + entry[2] + " " + entry[3] + " seen=" + clock());
        }
    }
}

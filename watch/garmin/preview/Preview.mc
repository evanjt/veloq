import Toybox.Activity;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;
import Toybox.WatchUi;

// The field held in one state for a screenshot, or carrying a 30-set lift for a memory reading.
// Built only by field.sh, with PREVIEW_STATE from a generated file.
function makeField() as LiftField {
    return new PreviewField(PREVIEW_STATE);
}

class PreviewField extends LiftField {
    enum {
        WAITING,
        WORKING,
        RESTING,
        RESTING_OPEN,
        DONE,
        SHARED_WORKING,
        SHARED_RESTING,
        SENDING,
        SILENT,
        LONG_NAME,
        AWAY,
        EMPTY,
        PRESS_START,
        PAUSED,
        PAUSED_RESTING,
        SHARED_THREE_WORKING,
        SHARED_THREE_RESTING,
        MEMORY = 99
    }

    var mState as Number;
    var mPeak as Number = 0;

    function initialize(state as Number) {
        LiftField.initialize();
        mState = state;
        mLift = new Lift();
        mOutbox = new Outbox();
        mHeardAt = System.getTimer();
        if (state == WAITING || state == AWAY) { return; }
        if (state == EMPTY) {
            mLift.id = "strength-1800000000";
            mLift.began = LiftField.now() - 5400;
            return;
        }
        if (state == MEMORY) {
            var sets = [];
            for (var e = 0; e < 10; e++) {
                for (var s = 0; s < 3; s++) {
                    sets.add([e, s, "Exercise number " + e, s % 2 == 0 ? "left" : null, "12 × 23.5 kg", 90,
                        s + 1, 3, "10 × 23.5 kg"]);
                }
            }
            mLift.takePlan({ "id" => "strength-1800000000", "rev" => 1, "part" => 0, "parts" => 1,
                "q" => 0, "p" => 1, "sets" => sets });
            for (var i = 0; i < 59; i++) { queue(mLift.forward(LiftField.now(), 120)); }
            return;
        }
        var row = state == LONG_NAME ? "Single-arm dumbbell row with a pause at the top" : "Single-arm row";
        var restAfterRight = state == RESTING_OPEN ? 0 : 90;
        mLift.takePlan({ "id" => "strength-1800000000", "rev" => 1, "part" => 0, "parts" => 1,
            "q" => 0, "p" => 1, "sets" => [
                [0, 0, row, "left", "8 × 31 kg", 10, 1, 3, "8 × 31 kg"],
                [0, 1, row, "right", "8 × 31 kg", restAfterRight, 1, 3, "8 × 31 kg"],
                [0, 2, row, "left", "8 × 31 kg", 10, 2, 3, "8 × 28.5 kg"],
                [0, 3, row, "right", "8 × 31 kg", 90, 2, 3, "8 × 28.5 kg"],
                [1, 0, "Incline bench press", null, "10 × 21 kg", 120, 1, 3, "10 × 21 kg"],
                [1, 1, "Incline bench press", null, "10 × 21 kg", 120, 2, 3, null],
                [2, 0, "Push-up", null, "20 reps", 90, 1, 2, "18 reps"],
                [2, 1, "Push-up", null, "20 reps", 0, 2, 2, null]
            ] });
        var presses = state == DONE ? 15 : (state == RESTING || state == RESTING_OPEN || state == SHARED_RESTING || state == SHARED_THREE_RESTING || state == PAUSED_RESTING ? 3 : 4);
        for (var i = 0; i < presses; i++) { mLift.forward(LiftField.now() - 30, 131); }
        if (state == SENDING || state == SILENT) {
            queue(mLift.reps(7, LiftField.now(), mLift.lastSet()));
            queue(mLift.forward(LiftField.now(), 131));
            mLift.back(LiftField.now());
            queue(mLift.forward(LiftField.now(), 131));
        }
    }

    function shared() as Boolean {
        return mState == SHARED_WORKING || mState == SHARED_RESTING
            || mState == SHARED_THREE_WORKING || mState == SHARED_THREE_RESTING;
    }

    // The preview's shared states sit at the top of the face, full width.
    function obscurity() as Number {
        return shared() ? WatchUi.OBSCURE_TOP | WatchUi.OBSCURE_LEFT | WatchUi.OBSCURE_RIGHT : getObscurityFlags();
    }

    function phoneState() as Number {
        if (mState == SENDING) { return PHONE_SENDING; }
        if (mState == SILENT) { return PHONE_SILENT; }
        return PHONE_CONNECTED;
    }

    function reachable() as Boolean { return mState != AWAY; }

    function pump() as Void {}

    function compute(info as Activity.Info) as Void {
        mElapsedMs = mState == WAITING || mState == AWAY ? 0 : 23 * 60000 + 14000;
        mTimerState = Activity.TIMER_STATE_ON;
        if (mState == PRESS_START) { mTimerState = Activity.TIMER_STATE_OFF; }
        if (mState == PAUSED || mState == PAUSED_RESTING) { mTimerState = Activity.TIMER_STATE_PAUSED; }
        mHeartRate = mLift.resting ? 118 : 131;
        mAverageHeartRate = 117;
        measure();
    }

    function onUpdate(dc as Dc) as Void {
        if (shared()) {
            // The device's own layouts on a face of 260: the top of two fields is 129 high and the
            // top of three is 82, each the full width and touching the face's top.
            var w = dc.getWidth();
            var h = dc.getHeight();
            var bh = mState == SHARED_THREE_WORKING || mState == SHARED_THREE_RESTING ? h * 82 / 260 : h * 129 / 260;
            var box = Graphics.createBufferedBitmap({ :width => w, :height => bh }).get() as BufferedBitmap;
            mFace.draw(box.getDc(), self, Graphics.COLOR_BLACK, LiftField.now());
            dc.setColor(Graphics.COLOR_DK_GRAY, Graphics.COLOR_BLACK);
            dc.clear();
            dc.drawBitmap(0, 0, box);
            dc.drawRectangle(0, 0, w, bh + 1);
        } else {
            LiftField.onUpdate(dc);
        }
        if (mState == MEMORY) {
            var menus = [LiftMenu.main(self), LiftMenu.sets(self), LiftMenu.reps(mLift, mLift.lastSet() as Array)];
            measure();
            menus = null;
        }
    }

    function measure() as Void {
        if (mState != MEMORY) { return; }
        var stats = System.getSystemStats();
        if (stats.usedMemory > mPeak) { mPeak = stats.usedMemory; }
        System.println("memory peak=" + mPeak + " total=" + stats.totalMemory + " events=" + mOutbox.size());
    }
}

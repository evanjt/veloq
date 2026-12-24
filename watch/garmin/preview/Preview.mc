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
        if (state == WAITING) { return; }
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
        var presses = state == DONE ? 15 : (state == RESTING || state == RESTING_OPEN || state == SHARED_RESTING ? 3 : 4);
        for (var i = 0; i < presses; i++) { mLift.forward(LiftField.now() - 30, 131); }
        if (state == SENDING || state == SILENT) {
            queue(mLift.reps(7, LiftField.now(), mLift.lastSet()));
            queue(mLift.forward(LiftField.now(), 131));
            mLift.back(LiftField.now());
            queue(mLift.forward(LiftField.now(), 131));
        }
    }

    function phoneState() as Number {
        if (mState == SENDING) { return PHONE_SENDING; }
        if (mState == SILENT) { return PHONE_SILENT; }
        return PHONE_CONNECTED;
    }

    function pump() as Void {}

    function compute(info as Activity.Info) as Void {
        mElapsedMs = mState == WAITING ? 0 : 23 * 60000 + 14000;
        mHeartRate = mLift.resting ? 118 : 131;
        mAverageHeartRate = 117;
        measure();
    }

    function onUpdate(dc as Dc) as Void {
        if (mState == SHARED_WORKING || mState == SHARED_RESTING) {
            var w = dc.getWidth();
            var h = dc.getHeight();
            var bw = w * 8 / 10;
            var bh = h * 3 / 10;
            var box = Graphics.createBufferedBitmap({ :width => bw, :height => bh }).get() as BufferedBitmap;
            mFace.draw(box.getDc(), self, Graphics.COLOR_BLACK, LiftField.now());
            dc.setColor(Graphics.COLOR_DK_GRAY, Graphics.COLOR_BLACK);
            dc.clear();
            dc.drawBitmap((w - bw) / 2, (h - bh) / 2, box);
            dc.drawRectangle((w - bw) / 2 - 1, (h - bh) / 2 - 1, bw + 2, bh + 2);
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

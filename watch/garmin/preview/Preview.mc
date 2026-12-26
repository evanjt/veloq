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
        RUN_ON,
        RUN_FIRST,
        RUN_OFF,
        RUN_FINISH,
        RUN_PAUSED,
        RUN_READY,
        RUN_LAST,
        RUN_GPS,
        RUN_NONE,
        RUN_SHARED,
        RUN_SHARED_THREE,
        NOT_HEARD,
        MEMORY = 99
    }

    const SECTIONS = 40;
    const PER_BATCH = 5;
    const SECTION_POINTS = 64;

    var mState as Number;
    var mPeak as Number = 0;
    // What the held sections add to the memory in use, as a MEMORY field has them in the follower.
    var mAdded as Number = 0;
    var mBefore as Number = 0;
    var mBatches as Number = 0;
    var mHeld as Boolean = false;

    function initialize(state as Number) {
        LiftField.initialize();
        mState = state;
        mLift = new Lift();
        mOutbox = new Outbox();
        mHeardAt = System.getTimer();
        if (running()) {
            mRole = Lift.ROLE_SECTIONS;
            return;
        }
        if (state == NOT_HEARD) { mHeardAt = null; return; }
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

    // The most sections the phone sends, each at the most points a section keeps and timed both
    // ways: a batch a step as the phone sends them, then a few a step into the follower as the
    // field loads them, each step in its own update so the watchdog sees what a tick sees.
    function growSections() as Void {
        if (mBatches < SECTIONS / PER_BATCH) {
            if (mBatches == 0) { mBefore = System.getSystemStats().usedMemory; }
            var held = [];
            for (var n = 0; n < SECTIONS; n++) {
                held.add("section-" + n);
                held.add(1);
            }
            var batch = [];
            for (var k = 0; k < PER_BATCH; k++) { batch.add(memorySection(mBatches * PER_BATCH + k)); }
            mSections.take({ "k" => "sec", "v" => 1, "n" => 1, "i" => mBatches, "w" => held, "s" => batch });
            mBatches++;
        } else if ((mFilled < mSections.size() || mStale) && !mHeld) {
            var before = mFilled;
            fill();
            // No section taken in a step that was not a restart means memory is as full as the
            // field lets it be.
            if (mFilled == before && !mStale) { mHeld = true; }
        } else {
            mAdded = System.getSystemStats().usedMemory - mBefore;
            return;
        }
        track();
        WatchUi.requestUpdate();
    }

    function track() as Void {
        var used = System.getSystemStats().usedMemory;
        if (used > mPeak) { mPeak = used; }
    }

    function memorySection(n as Number) as Dictionary {
        var points = [];
        var forward = [0, 300, 310];
        var back = [1, 290, 300];
        for (var i = 0; i < SECTION_POINTS; i++) {
            points.add(i * 5);
            points.add((i % 7) * 3 + n);
            forward.add(i * 5);
            back.add(i * 5);
        }
        return { "id" => "section-" + n, "r" => 1, "name" => "Section number " + n,
            "at" => [46500000 + n * 1000, 6500000], "p" => points, "h" => [1.0, 0.0, 1.0, 0.0],
            "d" => [forward, back] };
    }

    function shared() as Boolean {
        return mState == SHARED_WORKING || mState == SHARED_RESTING
            || mState == SHARED_THREE_WORKING || mState == SHARED_THREE_RESTING
            || mState == RUN_SHARED || mState == RUN_SHARED_THREE;
    }

    function running() as Boolean { return mState >= RUN_ON && mState <= RUN_SHARED_THREE; }

    // The run screen in the state the preview names, with a section 40 % through.
    function runState(now as Number) as Dictionary {
        var on = { "k" => "on", "name" => "Lake path", "time" => 185.0, "gap" => -3.4, "frac" => 0.4 };
        var last = mState == RUN_LAST ? "Lake path" : null;
        if (mState == RUN_FIRST) { on["gap"] = null; }
        if (mState == RUN_OFF) {
            on["k"] = "off";
            on["gap"] = null;
        }
        if (mState == RUN_FINISH) {
            on["k"] = "finish";
            on["best"] = 1.2;
            on["frac"] = 1.0;
        }
        var shown = mState == RUN_ON || mState == RUN_FIRST || mState == RUN_OFF || mState == RUN_FINISH
            || mState == RUN_PAUSED || mState == RUN_SHARED || mState == RUN_SHARED_THREE ? on : null;
        var count = mState == RUN_NONE ? 0 : 24;
        return RunScreen.state(shown, count, mState != RUN_GPS, last, 252.0, now - 3 * 86400, now,
            mState == RUN_PAUSED);
    }

    // The preview's shared states sit at the top of the face, full width.
    function obscurity() as Number {
        return shared() ? WatchUi.DataField.OBSCURE_TOP | WatchUi.DataField.OBSCURE_LEFT | WatchUi.DataField.OBSCURE_RIGHT : getObscurityFlags();
    }

    function phoneState() as Number {
        if (mState == SENDING) { return PHONE_SENDING; }
        if (mState == SILENT) { return PHONE_SILENT; }
        return PHONE_CONNECTED;
    }

    // The simulator's profile is not a strength one, so the role is the state's own.
    function readRole() as Boolean { return takeRole(running() ? Lift.ROLE_SECTIONS : Lift.ROLE_LIFT); }

    function reachable() as Boolean { return mState != AWAY; }

    function pump() as Void {}

    function compute(info as Activity.Info) as Void {
        mElapsedMs = mState == WAITING || mState == AWAY || mState == NOT_HEARD ? 0 : 23 * 60000 + 14000;
        mTimerState = Activity.TIMER_STATE_ON;
        if (mState == PRESS_START) { mTimerState = Activity.TIMER_STATE_OFF; }
        if (mState == PAUSED || mState == PAUSED_RESTING || mState == RUN_PAUSED) { mTimerState = Activity.TIMER_STATE_PAUSED; }
        mHeartRate = mLift.resting ? 118 : 131;
        mAverageHeartRate = 117;
        if (mState == MEMORY) { fill(); }
        measure();
    }

    function onUpdate(dc as Dc) as Void {
        if (shared()) {
            // The device's own layouts on a face of 260: the top of two fields is 129 high and the
            // top of three is 82, each the full width and touching the face's top.
            var w = dc.getWidth();
            var h = dc.getHeight();
            var bh = mState == SHARED_THREE_WORKING || mState == SHARED_THREE_RESTING || mState == RUN_SHARED_THREE ? h * 82 / 260 : h * 129 / 260;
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
            growSections();
            var menus = [LiftMenu.main(self), LiftMenu.sets(self), LiftMenu.reps(mLift, mLift.lastSet() as Array)];
            measure();
            menus = null;
        }
    }

    function measure() as Void {
        if (mState != MEMORY) { return; }
        var stats = System.getSystemStats();
        if (stats.usedMemory > mPeak) { mPeak = stats.usedMemory; }
        System.println("memory peak=" + mPeak + " total=" + stats.totalMemory + " events=" + mOutbox.size() + " sections=" + mSections.size() + " followed=" + mFilled + " added=" + mAdded);
    }
}

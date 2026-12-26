import Toybox.Activity;
import Toybox.Application;
import Toybox.Attention;
import Toybox.Communications;
import Toybox.FitContributor;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Position;
import Toybox.System;
import Toybox.Time;
import Toybox.WatchUi;

class SendListener extends Communications.ConnectionListener {
    var mDone as Method;

    function initialize(done as Method) {
        ConnectionListener.initialize();
        mDone = done;
    }

    function onComplete() as Void { mDone.invoke(true); }

    function onError() as Void { mDone.invoke(false); }
}

// The phone mark: it answered lately, presses are on their way, or it is not answering.
enum {
    PHONE_CONNECTED,
    PHONE_SENDING,
    PHONE_SILENT
}

// The alert drawn over another data screen when a section is about to start.
class StartAlert extends WatchUi.DataFieldAlert {
    var mText as String;

    function initialize(text as String) {
        DataFieldAlert.initialize();
        mText = text;
    }

    function onUpdate(dc as Dc) as Void {
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_BLACK);
        dc.clear();
        dc.drawText(dc.getWidth() / 2, dc.getHeight() / 2, Graphics.FONT_SMALL, mText,
            Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
    }
}

class LiftField extends WatchUi.DataField {
    const SEND_TIMEOUT_MS = 10000;
    // An event out this long with no word from the phone means it is not answering.
    const SILENT_MS = 15000;
    // The simulator fails when a message's string fields together pass 32 bytes. A session id is
    // about 20 characters and fills the session message on its own.
    const SESSION_BYTES = 32;
    // A plan handle is at most 16 characters, and the field holds one more byte for its end. It
    // sits on the lap message, since the session message has no room beside the session id.
    const PLAN_BYTES = 17;
    // Building many sections in one compute trips the watchdog, so a few go in each.
    const FILL_PER_TICK = 4;
    // The follower stops taking sections with this little memory free: a section loads through
    // about 3 KB of its stored form, and the rest is for the field's own work.
    const FILL_RESERVE_BYTES = 8192;
    // A position older than this is no longer a fix.
    const FIX_STALE_S = 10.0;
    // The followed workout's own storage key, beside `lift`, `out` and the section keys.
    const WORKOUT_KEY = "wf";

    var mLift as Lift = new Lift();
    // Laps pressed with no plan held, kept for the phone to place when a lift begins.
    var mLoose as Loose = new Loose();
    var mOutbox as Outbox = new Outbox();
    var mSessionField as FitContributor.Field;
    var mPlanField as FitContributor.Field;
    var mSessionWritten as String or Null = null;
    var mSendingSince as Number or Null = null;
    var mHeardAt as Number or Null = null;
    var mBuzzed as Boolean = true;
    // The phone link as the last compute saw it. It starts false, so the first compute says hello
    // when a phone is there; nothing transmits before the field is up.
    var mLinked as Boolean = false;
    var mElapsedMs as Number = 0;
    var mHeartRate as Number = 0;
    var mAverageHeartRate as Number = 0;
    // The activity timer as the last compute saw it, one of Activity.TIMER_STATE_*. It starts on, so
    // a screen that has not been computed yet does not claim the timer is off.
    var mTimerState as Number = Activity.TIMER_STATE_ON;
    var mFace as Face = new Face();
    var mPulse as Pulse = new Pulse();
    var mStarts as Starts = new Starts();
    // The lift was finished or discarded on the phone, which the screen says until another begins.
    var mOver as Boolean = false;
    // What the screen is for in this activity. Outside the lift role every press, timer and
    // phone message about a lift is ignored, and a held lift stays stored for the next Strength.
    var mRole as Number = Lift.ROLE_LIFT;
    // The phone spoke a later version than this field reads, so the field is the side to update.
    var mNewer as Boolean = false;
    // A press was refused because the outbox is full, and a store write failed.
    var mRefused as Boolean = false;
    var mSaveFailed as Boolean = false;
    // Follows the sections in a run, filled from the store a few a tick.
    var mFollow as Follow = new Follow([]);
    // The sections the phone sent, one storage key each.
    var mSections as SectionStore = new SectionStore();
    // The planned entries the phone sent, one storage key each.
    var mPlan as PlanStore = new PlanStore();
    // The handle of the entry picked in this activity, marked followed when the activity ends.
    var mPicked as String or Null = null;
    // The planned workout being followed, kept under its own key with its place. It owns the screen
    // in every role but the lift's.
    var mWorkout as Workout or Null = null;
    // The step in hand as the record holds it, counted from 1, and 0 when none is.
    var mStepField as FitContributor.Field;
    var mStepWritten as Number = -1;
    // The distance so far in metres, and the live figure the step's target is read against.
    var mMetres as Float = 0.0;
    var mLive as Number = 0;
    // The follower holds less than the store: it starts again once nothing is being followed.
    var mStale as Boolean = true;
    // How many of the store's sections the follower has taken.
    var mFilled as Number = 0;
    // The FIT sport of the activity now running, 2 for cycling and 1 for any other.
    var mSport as Number = 1;
    // The follower's clock starts with the field, so its seconds stay small enough for a float.
    var mClockStart as Number = 0;
    // The follower's second of the last usable position, or null before one.
    var mFixAt as Float or Null = null;
    // The finishes the athlete has been buzzed for.
    var mBuzzedFinishes as Number = 0;

    function initialize() {
        DataField.initialize();
        mClockStart = System.getTimer();
        mSessionField = createField("veloq_session", 0, FitContributor.DATA_TYPE_STRING,
            { :mesgType => FitContributor.MESG_TYPE_SESSION, :count => SESSION_BYTES });
        mPlanField = createField("veloq_plan", 2, FitContributor.DATA_TYPE_STRING,
            { :mesgType => FitContributor.MESG_TYPE_LAP, :count => PLAN_BYTES });
        mStepField = createField("veloq_step", 1, FitContributor.DATA_TYPE_UINT8,
            { :mesgType => FitContributor.MESG_TYPE_RECORD });
        mStepField.setData(0);
        var kept = Application.Storage.getValue("lift");
        if (kept instanceof Dictionary) {
            // An empty lift an older field kept goes now, so the hello names none.
            mLift.reopen(kept);
            if (mLift.id == null) { saveLift(); }
        }
        readRole();
        reopenWorkout();
        mOutbox.restore(Application.Storage.getValue("out"));
        mLoose.restore(Application.Storage.getValue("loose"));
        // The outbox is written before the lift, so a field closed between the two holds a press
        // the lift's count has not seen.
        if (mLift.id != null) {
            mLift.reach(mOutbox.highest(mLift.id as String));
            mLift.replay(mOutbox.eventsOf(mLift.id as String));
        }
        if (mRole == Lift.ROLE_LIFT) { writeSession(); }
        Communications.registerForPhoneAppMessages(method(:onPhone));
    }

    // Tells the phone the version and the plan held. It is not queued or resent: the next one
    // replaces a lost one.
    function sayHello() as Void {
        var hello = mLift.hello(FieldVersion.VALUE);
        hello["role"] = Lift.roleName(mRole);
        if (mRole != Lift.ROLE_LIFT) {
            hello.remove("id");
            hello.remove("rev");
        }
        Communications.transmit(hello, null, new SendListener(method(:onBegun)));
        // Laps pressed with no plan go after the hello and are sent again with each, until the phone answers.
        if (mLoose.size() > 0) {
            Communications.transmit(mLoose.wire(), null, new SendListener(method(:onBegun)));
        }
    }

    // The role of the activity now running, read from its profile. A profile not yet known is the
    // lift's. True when the role changed, as a multisport leg does.
    function readRole() as Boolean {
        var sport = null;
        var sub = null;
        if (Activity has :getProfileInfo) {
            var profile = Activity.getProfileInfo();
            if (profile != null) {
                sport = profile.sport;
                sub = profile.subSport;
            }
        }
        var family = sport == 2 ? 2 : 1;
        if (family != mSport) { mSport = family; mStale = true; }
        return takeRole(Lift.role(sport, sub));
    }

    function takeRole(role as Number) as Boolean {
        if (role == mRole) { return false; }
        mRole = role;
        return true;
    }

    // Which edges of the face the field touches, as the device reports them. A preview field says
    // what it is drawn as.
    function obscurity() as Number { return getObscurityFlags(); }

    function inLift() as Boolean { return mRole == Lift.ROLE_LIFT; }

    function onPhone(message as Communications.PhoneAppMessage) as Void {
        var data = message.data;
        if (!(data instanceof Dictionary)) { return; }
        if (Lift.later(data)) {
            // A phone newer than this field: its messages mean what this field cannot read, so
            // the screen says which side to update. A hello is still answered, so the phone hears
            // the version and can say the same.
            mHeardAt = System.getTimer();
            mNewer = true;
            if ("hello".equals(data["k"])) { sayHello(); }
            WatchUi.requestUpdate();
            return;
        }
        if (Lift.whole(data["v"]) != 1) { return; }
        mNewer = false;
        mHeardAt = System.getTimer();
        mOutbox.heard();
        var kind = data["k"];
        var changed = false;
        var refused = false;
        if ("hello".equals(kind)) {
            // Its waiting presses go out before the hello, so the phone reads them first.
            pump();
            sayHello();
        } else if ("looseack".equals(kind)) {
            // The phone holds the first `n` laps of that activity, so they leave and later ones stay.
            mLoose.drop(Lift.whole(data["at"]), Lift.whole(data["n"]));
            saveLoose();
        } else if ("sec".equals(kind)) {
            takeSections(data);
        } else if ("days".equals(kind)) {
            takePlan(data);
        } else if ("ack".equals(kind) && data["id"] instanceof String) {
            // An acknowledgement is the only word that takes presses off, in every role.
            mOutbox.ack(data["id"] as String, Lift.whole(data["q"]));
            mLift.acknowledge(Lift.whole(data["q"]));
            saveOutbox();
        } else if (!inLift()) {
            return;
        } else if ("over".equals(kind)) {
            var overId = data["id"];
            if (overId instanceof String && overId.equals(mLift.id)) {
                // Its waiting presses stay until the phone acknowledges them, whatever it says of the lift.
                changed = mLift.takeOver(data);
                mOver = changed;
                mBuzzed = true;
            }
        } else if ("starts".equals(kind)) {
            mOver = false;
            if (mLift.id != null) {
                mLift.drop();
                changed = true;
            }
            mStarts.take(data);
        } else if ("plan".equals(kind)) {
            // A plan for a lift whose stop is still waiting would start it again as live.
            var planId = data["id"];
            refused = planId instanceof String && mOutbox.stops(planId);
            var before = mLift.id;
            changed = !refused && mLift.takePlan(data);
            if (changed && (before == null || !before.equals(mLift.id))) { mLift.began = now(); }
            if (changed) {
                mOver = false;
                mLift.reach(mOutbox.highest(mLift.id as String));
                mStarts.clear();
                sayHello();
            }
        } else if ("place".equals(kind)) {
            var wasResting = mLift.resting;
            // A place for a plan the watch does not hold asks the phone to send it.
            if (data["id"] instanceof String && !mLift.holds(data) && !mOutbox.stops(data["id"] as String)) {
                sayHello();
            }
            changed = mLift.takePlace(data);
            if (changed && mLift.resting) { mBuzzed = mLift.restEnd == 0 || mLift.restEnd <= now(); }
            // A set ended on the phone starts the rest with one short buzz. A resend of the same
            // place finds the rest already running and stays quiet.
            if (changed && mLift.resting && !wasResting && mSections.buzzRest && Attention has :vibrate) {
                Attention.vibrate([new Attention.VibeProfile(75, 200)]);
            }
        }
        if (!refused && ("plan".equals(kind) || "place".equals(kind)) && data["id"] instanceof String) {
            mOutbox.ack(data["id"] as String, Lift.whole(data["q"]));
            mLift.acknowledge(Lift.whole(data["q"]));
            saveOutbox();
        }
        if (changed) {
            saveLift();
            writeSession();
        }
        pump();
        WatchUi.requestUpdate();
    }

    // A batch of sections from the phone, kept in any role and answered with every section held.
    // The answer is not queued or resent: a lost one leaves the batch owed at the next sync.
    function takeSections(batch as Dictionary) as Void {
        if (mSections.take(batch)) { mStale = true; }
        Communications.transmit(mSections.held(batch), null, new SendListener(method(:onBegun)));
    }

    // A batch of planned entries from the phone, kept in any role and answered with every entry
    // held. Like the sections' answer it is not queued or resent.
    function takePlan(batch as Dictionary) as Void {
        mPlan.take(batch);
        Communications.transmit(mPlan.held(batch), null, new SendListener(method(:onBegun)));
    }

    // The athlete picked a planned entry from the menu.
    function pick(handle as String) as Void {
        mPicked = handle;
        writePlan(handle);
        var entry = mPlan.load(handle);
        if (entry == null || !(entry["s"] instanceof Array) || (entry["s"] as Array).size() == 0) {
            mWorkout = null;
            Application.Storage.deleteValue(WORKOUT_KEY);
            return;
        }
        // The steps are copied under their own key, so a newer revision of the entry never moves
        // the workout under the athlete.
        var workout = new Workout(entry["s"] as Array);
        workout.begin(mElapsedMs / 1000, mMetres);
        mWorkout = workout;
        Application.Storage.setValue(WORKOUT_KEY, { "h" => handle, "s" => entry["s"], "p" => workout.keep() });
        writeStep();
        WatchUi.requestUpdate();
    }

    // A field opened again in the middle of a workout returns to its step. The settings keys the
    // lift and the sections use are never written from here.
    function reopenWorkout() as Void {
        var kept = Application.Storage.getValue(WORKOUT_KEY);
        if (!(kept instanceof Dictionary) || inLift()) { return; }
        var steps = (kept as Dictionary)["s"];
        var handle = (kept as Dictionary)["h"];
        if (!(steps instanceof Array) || !(handle instanceof String)) { return; }
        var workout = new Workout(steps as Array);
        if (!workout.restore((kept as Dictionary)["p"])) { return; }
        mWorkout = workout;
        mPicked = handle as String;
        writePlan(handle as String);
    }

    // The entry the athlete follows goes on the lap messages, so the phone can pair the activity
    // with it. A second pick replaces it, and a handle that does not fit is not written, never cut.
    function writePlan(handle as String) as Void {
        if (handle.length() >= PLAN_BYTES) { return; }
        mPlanField.setData(handle);
    }

    // The place goes to storage at each change of step, never every tick.
    function keepWorkout() as Void {
        var workout = mWorkout;
        var kept = Application.Storage.getValue(WORKOUT_KEY);
        if (workout == null || !(kept instanceof Dictionary)) { return; }
        (kept as Dictionary)["p"] = workout.keep();
        Application.Storage.setValue(WORKOUT_KEY, kept);
    }

    // The record field holds the step in hand, so the steps come home with the activity.
    function writeStep() as Void {
        var workout = mWorkout;
        var value = workout == null ? 0 : workout.number();
        if (value == mStepWritten) { return; }
        mStepField.setData(value);
        mStepWritten = value;
    }

    // One vibration at a change of step, only when the athlete turned "Vibrate at each step" on.
    function stepChanged(moved as Boolean) as Void {
        if (!moved) { return; }
        keepWorkout();
        writeStep();
        if (mPlan.settings.size() > 1 && mPlan.settings[1] == 1 && Attention has :vibrate) {
            Attention.vibrate([new Attention.VibeProfile(75, 300)]);
        }
        WatchUi.requestUpdate();
    }

    // The menu's Skip, Undo and stop. Each answers whether it changed anything.
    function skipStep() as Boolean {
        var workout = mWorkout;
        if (workout == null) { return false; }
        var moved = workout.skip(mElapsedMs / 1000, mMetres);
        stepChanged(moved);
        return moved;
    }

    function undoStep() as Boolean {
        var workout = mWorkout;
        if (workout == null) { return false; }
        var moved = workout.undo(mElapsedMs / 1000, mMetres);
        stepChanged(moved);
        return moved;
    }

    // Lets go of the workout, from the menu; sections come back in a run.
    function stopWorkout() as Void {
        mWorkout = null;
        Application.Storage.deleteValue(WORKOUT_KEY);
        writeStep();
        WatchUi.requestUpdate();
    }

    // How far through the step in hand, 0 to 1, for the ring. A step that waits has none.
    function stepFraction() as Float {
        var workout = mWorkout;
        if (workout == null || workout.over()) { return 0.0; }
        var step = workout.current() as Array;
        var size = Workout.length(step);
        var left = workout.left(mElapsedMs / 1000, mMetres);
        if (size <= 0 || left < 0) { return 0.0; }
        return 1.0 - left.toFloat() / size;
    }

    // Moves a few stored sections into the follower. A changed store starts it again, though not
    // while a section is being followed.
    function fill() as Void {
        if (mStale) {
            if (mFollow.busy()) { return; }
            var before = mFollow;
            mFollow = new Follow([]);
            mFollow.lastName = before.lastName;
            mFollow.lastTime = before.lastTime;
            mFollow.finished = before.finished;
            mFilled = 0;
            mStale = false;
        }
        for (var n = 0; n < FILL_PER_TICK && mFilled < mSections.size(); n++) {
            if (System.getSystemStats().freeMemory < FILL_RESERVE_BYTES) { return; }
            var section = mSections.loadFor(mFilled, mSport);
            if (section != null) { mFollow.add(section); }
            mFilled++;
        }
    }

    function onTimerLap() as Void {
        var workout = mWorkout;
        if (!inLift() && workout != null) {
            stepChanged(workout.press(mElapsedMs / 1000, mMetres));
            return;
        }
        if (!inLift()) { return; }
        if (!mLift.live()) {
            keepLoose();
            return;
        }
        step(true);
    }

    // A lap with no plan held is kept, never dropped, and the screen counts it.
    function keepLoose() as Void {
        if (mTimerState != Activity.TIMER_STATE_ON) { return; }
        if (!mLoose.add(now(), mElapsedMs / 1000)) { return; }
        saveLoose();
        WatchUi.requestUpdate();
    }

    function saveLoose() as Void {
        try {
            if (mLoose.size() == 0) {
                Application.Storage.deleteValue("loose");
            } else {
                Application.Storage.setValue("loose", mLoose.keep());
            }
        } catch (e) {
            mSaveFailed = true;
        }
    }

    // The timer stops while the field still runs, so the phone hears it before any save.
    function onTimerStop() as Void {
        if (!inLift()) { return; }
        mPulse.pause();
        queue(mLift.pause(now()));
    }

    function onTimerPause() as Void {
        if (!inLift()) { return; }
        mPulse.pause();
        queue(mLift.pause(now()));
    }

    function onTimerStart() as Void {
        if (!inLift()) { return; }
        mPulse.resume();
        queue(mLift.resume(now()));
    }

    function onTimerResume() as Void {
        if (!inLift()) { return; }
        mPulse.resume();
        queue(mLift.resume(now()));
    }

    // The activity is saved or discarded: the session's clock stops with it.
    function onTimerReset() as Void {
        if (mRole == Lift.ROLE_SECTIONS) { mFollow.end(clock()); }
        // The field is not told a save from a discard, so both mark the entry followed.
        var picked = mPicked;
        if (picked != null) {
            mPlan.markFollowed(picked as String);
            mPicked = null;
        }
        if (mWorkout != null) { stopWorkout(); }
        if (!inLift()) { return; }
        mStarts.clear();
        queue(mLift.stop(now()));
    }

    // A correction from a tap or the menu, one step either way.
    function correct(forward as Boolean) as Void {
        if (!inLift()) { return; }
        step(forward);
        WatchUi.requestUpdate();
    }

    // True when the number counted, so the menu it came from may show it.
    function setReps(count as Number, set as Array) as Boolean {
        if (!inLift() || !refuseWhenFull()) { return false; }
        var event = mLift.reps(count, now(), set);
        queue(event);
        WatchUi.requestUpdate();
        return event != null;
    }

    // True when the weight counted, so the menu it came from may show it.
    function setWeight(value, set as Array) as Boolean {
        if (!inLift() || !refuseWhenFull()) { return false; }
        var event = mLift.weight(value, now(), set);
        queue(event);
        WatchUi.requestUpdate();
        return event != null;
    }

    function step(forward as Boolean) as Void {
        if (!refuseWhenFull()) { return; }
        var event = forward ? mLift.forward(now(), mHeartRate) : mLift.back(now());
        if (event != null && mLift.resting) { mBuzzed = mLift.restLeft(now()) == 0; }
        queue(event);
    }

    // True when the outbox has room for a press. A full one moves nothing, so the place the watch
    // shows is never ahead of what the phone can be told, and the athlete feels the refusal.
    function refuseWhenFull() as Boolean {
        if (!mLift.live() || mOutbox.roomForPress()) { return true; }
        mRefused = true;
        if (Attention has :vibrate) {
            Attention.vibrate([new Attention.VibeProfile(100, 600)]);
        }
        WatchUi.requestUpdate();
        return false;
    }

    function queue(event as Array or Null) as Void {
        if (event == null) { return; }
        if (!mOutbox.add(event)) { mLift.unmake(); }
        saveOutbox();
        saveLift();
        pump();
    }

    function writeSession() as Void {
        var id = mLift.id;
        // A cut id would name another session, so one that does not fit is not written.
        if (id == null || id.equals(mSessionWritten) || id.length() >= SESSION_BYTES) { return; }
        mSessionField.setData(id);
        mSessionWritten = id;
    }

    // A write that fails leaves the lift and the outbox in memory, which go on, and says so.
    function saveLift() as Void {
        try {
            Application.Storage.setValue("lift", mLift.keep());
        } catch (e) {
            mSaveFailed = true;
        }
    }

    function saveOutbox() as Void {
        try {
            Application.Storage.setValue("out", mOutbox.keep());
        } catch (e) {
            mSaveFailed = true;
        }
    }

    // One message at a time: the watch's own send queue fills when several go at once.
    function pump() as Void {
        var at = System.getTimer();
        if (mSendingSince != null && at - (mSendingSince as Number) < SEND_TIMEOUT_MS) { return; }
        mSendingSince = null;
        var out = mOutbox.next(at);
        if (out == null) {
            var choice = mStarts.due(now());
            if (choice == null) { return; }
            mSendingSince = at;
            Communications.transmit(choice, null, new SendListener(method(:onSent)));
            return;
        }
        mSendingSince = at;
        Communications.transmit(Outbox.message(out), null, new SendListener(method(:onSent)));
    }

    // The heart rate, when one is due. It goes on its own and is not resent if the link drops it.
    function sendPulse() as Void {
        if (!inLift()) { return; }
        var at = System.getTimer();
        var reading = mPulse.take(at, now(), mLift, mHeartRate, mOutbox.size() > 0, mSendingSince != null);
        if (reading == null) { return; }
        mSendingSince = at;
        Communications.transmit(reading, null, new SendListener(method(:onSent)));
    }

    // The start the athlete chose on the watch. It is kept and sent through the same one-at-a-time
    // path as presses until a plan arrives. A repeat is harmless: the phone starts nothing while a
    // lift is live.
    function begin(at as Number) as Void {
        if (!inLift()) { return; }
        mStarts.choose(at, now());
        pump();
    }

    function onBegun(ok as Boolean) as Void {}

    function onSent(ok as Boolean) as Void {
        mSendingSince = null;
        if (ok) { pump(); }
    }

    // The phone is in Bluetooth reach, whether or not Veloq answers on it.
    function reachable() as Boolean { return System.getDeviceSettings().phoneConnected; }

    // Veloq has been heard since this screen opened.
    function heard() as Boolean { return mHeardAt != null; }

    // Seconds since Veloq was last heard, or null when it has not been.
    function heardSecs() as Number or Null {
        var at = mHeardAt;
        return at == null ? null : (System.getTimer() - at) / 1000;
    }

    // Lets go of a lift that holds no set, from the menu. It sends nothing: a lift with sets in it,
    // here or on the phone, is never touched, and a phone that still has the lift sends its plan
    // again. True when a lift was let go.
    function clearEmpty() as Boolean {
        if (!mLift.dropEmpty()) { return false; }
        mOver = false;
        saveLift();
        WatchUi.requestUpdate();
        return true;
    }

    function phoneState() as Number {
        var waiting = mOutbox.size() > 0;
        if (!System.getDeviceSettings().phoneConnected) { return PHONE_SILENT; }
        if (waiting) {
            var at = System.getTimer();
            var heard = mHeardAt == null ? SILENT_MS : at - (mHeardAt as Number);
            return mOutbox.waited(at) > SILENT_MS && heard > SILENT_MS ? PHONE_SILENT : PHONE_SENDING;
        }
        return mHeardAt == null ? PHONE_SILENT : PHONE_CONNECTED;
    }

    function compute(info as Activity.Info) as Void {
        mElapsedMs = info.timerTime == null ? 0 : info.timerTime as Number;
        mHeartRate = info.currentHeartRate == null ? 0 : info.currentHeartRate as Number;
        mAverageHeartRate = info.averageHeartRate == null ? 0 : info.averageHeartRate as Number;
        mTimerState = info.timerState == null ? Activity.TIMER_STATE_ON : info.timerState as Number;
        if (!mBuzzed && mSections.buzzRest && mLift.resting && mLift.restEnd > 0 && mLift.restLeft(now()) == 0) {
            mBuzzed = true;
            if (Attention has :vibrate) {
                Attention.vibrate([new Attention.VibeProfile(75, 400),
                    new Attention.VibeProfile(0, 200), new Attention.VibeProfile(75, 400)]);
            }
        }
        if (info.elapsedDistance != null) { mMetres = info.elapsedDistance as Float; }
        mLive = live(info);
        var workout = mWorkout;
        if (workout != null) {
            stepChanged(workout.update(mElapsedMs / 1000, mMetres));
            writeStep();
        }
        var linked = System.getDeviceSettings().phoneConnected;
        var turned = readRole();
        if (linked && (!mLinked || turned)) {
            pump();
            sayHello();
        }
        mLinked = linked;
        if (turned && inLift()) { writeSession(); }
        if (mRole == Lift.ROLE_SECTIONS) {
            fill();
            if (mWorkout == null) { follow(info); }
        }
        if (!inLift()) { return; }
        pump();
        sendPulse();
    }

    // The reading the step's target is against: watts, beats, or seconds a kilometre, 0 when none.
    function live(info as Activity.Info) as Number {
        var workout = mWorkout;
        if (workout == null || workout.over()) { return 0; }
        var metric = (workout.current() as Array)[Workout.ST_METRIC];
        if (metric == Workout.WATTS) { return info.currentPower == null ? 0 : info.currentPower as Number; }
        if (metric == Workout.BEATS) { return mHeartRate; }
        if (metric == Workout.PACE) {
            var speed = info.currentSpeed;
            return speed == null || (speed as Float) < 0.3 ? 0 : (1000.0 / (speed as Float)).toNumber();
        }
        return 0;
    }

    // A run's position goes to the section follower with elapsed time, which runs on through a
    // pause as the engine's section time does. The timer's clock stops there, so it is never used.
    function follow(info as Activity.Info) as Void {
        var at = info.currentLocation;
        var accuracy = info.currentLocationAccuracy;
        // A last known position is an old one repeated, and none at all is no fix.
        if (at == null || accuracy == null || accuracy < Position.QUALITY_POOR) { return; }
        var degrees = at.toDegrees();
        mFixAt = clock();
        mFollow.alerts = mSections.alertStart;
        mFollow.fix(clock(), degrees[0].toDouble(), degrees[1].toDouble());
        var coming = mFollow.takeAlert();
        if (coming != null) { warn(coming as Dictionary); }
        // One buzz for a finish, and none for a start.
        if (mFollow.finished > mBuzzedFinishes) {
            mBuzzedFinishes = mFollow.finished;
            if (mSections.buzzFinish && Attention has :vibrate) { Attention.vibrate([new Attention.VibeProfile(75, 300)]); }
        }
    }

    // A start ahead: one short buzz and the section's name with its best time over the data screen.
    function warn(coming as Dictionary) as Void {
        if (Attention has :vibrate) { Attention.vibrate([new Attention.VibeProfile(50, 200)]); }
        var best = coming["best"];
        var text = coming["name"] as String;
        if (best != null) { text = text + " " + Face.clock(RunScreen.seconds(best)); }
        showAlert(new StartAlert(text));
    }

    // A recent position is in hand.
    function fixed() as Boolean {
        var at = mFixAt;
        return at != null && clock() - (at as Float) < FIX_STALE_S;
    }

    // What the run screen shows now, as RunScreen.state describes it.
    function runState(now as Number) as Dictionary {
        return RunScreen.state(mFollow.screen(clock()), mSections.size(), fixed(), mFollow.lastName,
            mFollow.lastTime, mSections.came, now, Face.paused(mTimerState));
    }

    // Seconds since the field started, on the system clock.
    function clock() as Float { return (System.getTimer() - mClockStart) / 1000.0; }

    function onUpdate(dc as Dc) as Void {
        mFace.draw(dc, self, getBackgroundColor(), now());
    }

    static function now() as Number { return Time.now().value(); }
}

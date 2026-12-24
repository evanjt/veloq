import Toybox.Activity;
import Toybox.Application;
import Toybox.Attention;
import Toybox.Communications;
import Toybox.FitContributor;
import Toybox.Graphics;
import Toybox.Lang;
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

class LiftField extends WatchUi.DataField {
    const SEND_TIMEOUT_MS = 10000;
    // An event out this long with no word from the phone means it is not answering.
    const SILENT_MS = 15000;
    // The simulator fails on a longer string field. A session id is about 20 characters.
    const SESSION_BYTES = 32;

    var mLift as Lift = new Lift();
    var mOutbox as Outbox = new Outbox();
    var mSessionField as FitContributor.Field;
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

    function initialize() {
        DataField.initialize();
        mSessionField = createField("veloq_session", 0, FitContributor.DATA_TYPE_STRING,
            { :mesgType => FitContributor.MESG_TYPE_SESSION, :count => SESSION_BYTES });
        var kept = Application.Storage.getValue("lift");
        if (kept instanceof Dictionary) {
            mLift.restore(kept);
            if (mLift.id == null) { saveLift(); }
        }
        readRole();
        mOutbox.restore(Application.Storage.getValue("out"));
        // The outbox is written before the lift, so a field closed between the two holds a press
        // the lift's count has not seen.
        if (mLift.id != null) { mLift.reach(mOutbox.highest(mLift.id as String)); }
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
        return takeRole(Lift.role(sport, sub));
    }

    function takeRole(role as Number) as Boolean {
        if (role == mRole) { return false; }
        mRole = role;
        mHeartRate = 0;
        return true;
    }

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
        } else if (!inLift()) {
            return;
        } else if ("ack".equals(kind) && data["id"] instanceof String) {
            mOutbox.ack(data["id"] as String, Lift.whole(data["q"]));
            saveOutbox();
        } else if ("over".equals(kind)) {
            var overId = data["id"];
            if (overId instanceof String && overId.equals(mLift.id)) {
                // Its waiting presses go with it, and with them the buzz and the heart rate.
                mOutbox.ack(overId, 2147483647);
                saveOutbox();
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
            changed = !refused && mLift.takePlan(data);
            if (changed) {
                mOver = false;
                mLift.reach(mOutbox.highest(mLift.id as String));
                mStarts.clear();
                sayHello();
            }
        } else if ("place".equals(kind)) {
            changed = mLift.takePlace(data);
            if (changed && mLift.resting) { mBuzzed = mLift.restEnd == 0 || mLift.restEnd <= now(); }
        }
        if (!refused && ("plan".equals(kind) || "place".equals(kind)) && data["id"] instanceof String) {
            mOutbox.ack(data["id"] as String, Lift.whole(data["q"]));
            saveOutbox();
        }
        if (changed) {
            saveLift();
            writeSession();
        }
        pump();
        WatchUi.requestUpdate();
    }

    function onTimerLap() as Void {
        if (!inLift()) { return; }
        step(true);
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
        if (!inLift()) { return false; }
        var event = mLift.reps(count, now(), set);
        queue(event);
        WatchUi.requestUpdate();
        return event != null;
    }

    // True when the weight counted, so the menu it came from may show it.
    function setWeight(value, set as Array) as Boolean {
        if (!inLift()) { return false; }
        var event = mLift.weight(value, now(), set);
        queue(event);
        WatchUi.requestUpdate();
        return event != null;
    }

    function step(forward as Boolean) as Void {
        var event = forward ? mLift.forward(now(), mHeartRate) : mLift.back(now());
        if (event != null && mLift.resting) { mBuzzed = mLift.restLeft(now()) == 0; }
        queue(event);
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

    function saveLift() as Void { Application.Storage.setValue("lift", mLift.keep()); }

    function saveOutbox() as Void { Application.Storage.setValue("out", mOutbox.keep()); }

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
        mHeartRate = info.currentHeartRate == null || !inLift() ? 0 : info.currentHeartRate as Number;
        mAverageHeartRate = info.averageHeartRate == null ? 0 : info.averageHeartRate as Number;
        if (!mBuzzed && mLift.resting && mLift.restEnd > 0 && mLift.restLeft(now()) == 0) {
            mBuzzed = true;
            if (Attention has :vibrate) {
                Attention.vibrate([new Attention.VibeProfile(75, 400),
                    new Attention.VibeProfile(0, 200), new Attention.VibeProfile(75, 400)]);
            }
        }
        var linked = System.getDeviceSettings().phoneConnected;
        var turned = readRole();
        if (linked && (!mLinked || turned)) {
            pump();
            sayHello();
        }
        mLinked = linked;
        if (turned && inLift()) { writeSession(); }
        if (!inLift()) { return; }
        pump();
        sendPulse();
    }

    function onUpdate(dc as Dc) as Void {
        mFace.draw(dc, self, getBackgroundColor(), now());
    }

    static function now() as Number { return Time.now().value(); }
}

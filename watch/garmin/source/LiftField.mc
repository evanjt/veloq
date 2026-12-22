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
    var mElapsedMs as Number = 0;
    var mHeartRate as Number = 0;
    var mAverageHeartRate as Number = 0;
    var mFace as Face = new Face();

    function initialize() {
        DataField.initialize();
        mSessionField = createField("veloq_session", 0, FitContributor.DATA_TYPE_STRING,
            { :mesgType => FitContributor.MESG_TYPE_SESSION, :count => SESSION_BYTES });
        var kept = Application.Storage.getValue("lift");
        if (kept instanceof Dictionary) { mLift.restore(kept); }
        mOutbox.restore(Application.Storage.getValue("out"));
        writeSession();
        Communications.registerForPhoneAppMessages(method(:onPhone));
    }

    function onPhone(message as Communications.PhoneAppMessage) as Void {
        var data = message.data;
        if (!(data instanceof Dictionary) || Lift.whole(data["v"]) != 1) { return; }
        mHeardAt = System.getTimer();
        var kind = data["k"];
        var changed = false;
        if ("ack".equals(kind) && data["id"] instanceof String) {
            mOutbox.ack(data["id"] as String, Lift.whole(data["q"]));
            saveOutbox();
        } else if ("plan".equals(kind)) {
            changed = mLift.takePlan(data);
        } else if ("place".equals(kind)) {
            changed = mLift.takePlace(data);
            if (changed && mLift.resting) { mBuzzed = mLift.restEnd == 0 || mLift.restEnd <= now(); }
        }
        if (("plan".equals(kind) || "place".equals(kind)) && data["id"] instanceof String) {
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

    function onTimerLap() as Void { step(true); }

    // The activity is saved or discarded: the session's clock stops with it.
    function onTimerReset() as Void {
        queue(mLift.stop(now()));
    }

    // A correction from a tap or the menu, one step either way.
    function correct(forward as Boolean) as Void {
        step(forward);
        WatchUi.requestUpdate();
    }

    function setReps(count as Number) as Void {
        queue(mLift.reps(count, now()));
        WatchUi.requestUpdate();
    }

    function step(forward as Boolean) as Void {
        var event = forward ? mLift.forward(now(), mHeartRate) : mLift.back(now());
        if (event != null && mLift.resting) { mBuzzed = mLift.restLeft(now()) == 0; }
        queue(event);
    }

    function queue(event as Array or Null) as Void {
        if (event == null) { return; }
        if (!mOutbox.add(event)) { mLift.unmake(); }
        saveLift();
        saveOutbox();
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
        if (out == null) { return; }
        mSendingSince = at;
        Communications.transmit(Outbox.message(out), null, new SendListener(method(:onSent)));
    }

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
        mHeartRate = info.currentHeartRate == null ? 0 : info.currentHeartRate as Number;
        mAverageHeartRate = info.averageHeartRate == null ? 0 : info.averageHeartRate as Number;
        if (!mBuzzed && mLift.resting && mLift.restEnd > 0 && mLift.restLeft(now()) == 0) {
            mBuzzed = true;
            if (Attention has :vibrate) {
                Attention.vibrate([new Attention.VibeProfile(75, 400),
                    new Attention.VibeProfile(0, 200), new Attention.VibeProfile(75, 400)]);
            }
        }
        pump();
    }

    function onUpdate(dc as Dc) as Void {
        mFace.draw(dc, self, getBackgroundColor(), now());
    }

    static function now() as Number { return Time.now().value(); }
}

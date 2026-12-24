import Toybox.Lang;

// The watch's heart rate for the phone while a lift is live. A reading is sent about every
// EVERY_MS and is never queued, kept or sent again: the next one replaces a lost one. An event
// the phone has not named always goes first, and no reading goes while one send is in flight.
class Pulse {
    static const EVERY_MS = 5000;

    var mSentAt as Number or Null = null;
    // The timer is stopped or paused, so the lift is not being done.
    var mPaused as Boolean = false;

    function pause() as Void { mPaused = true; }

    function resume() as Void { mPaused = false; }

    // The reading message due at `at` (the watch's timer in ms) with the clock `clock` (seconds),
    // or null. A due reading counts as sent whether or not the link takes it.
    function take(at as Number, clock as Number, lift as Lift, bpm as Number, waiting as Boolean,
            sending as Boolean) as Dictionary or Null {
        var id = lift.id;
        if (id == null || !lift.live() || mPaused || bpm <= 0 || waiting || sending) {
            return null;
        }
        if (mSentAt != null && at - (mSentAt as Number) < EVERY_MS) { return null; }
        mSentAt = at;
        return { "k" => "hr", "v" => 1, "id" => id, "t" => clock, "b" => bpm };
    }
}

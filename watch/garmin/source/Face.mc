import Toybox.Activity;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;
import Toybox.System;
import Toybox.Time;
import Toybox.WatchUi;

// The ring and the glass's edge are kept clear by one part in this many of the face's width.
const SHARED_MARGIN = 50;

// Draws the field. As the only field on a round face it shows the whole lift. In a shared layout
// it shows the set in hand or the rest.
class Face {
    var mStrings as Dictionary = {};
    var mFront as Number = Graphics.COLOR_WHITE;
    var mBack as Number = Graphics.COLOR_BLACK;
    var mDim as Number = Graphics.COLOR_LT_GRAY;
    var mSize as Number = 260;
    var mPen as Number = 6;
    var mRun as RunScreen = new RunScreen();
    var mWorkoutScreen as WorkoutScreen = new WorkoutScreen();

    function text(id as ResourceId) as String {
        var found = mStrings.get(id);
        if (found == null) {
            found = WatchUi.loadResource(id) as String;
            mStrings.put(id, found);
        }
        return found as String;
    }

    function draw(dc as Dc, field as LiftField, back as Number, now as Number) as Void {
        mBack = back;
        mFront = back == Graphics.COLOR_BLACK ? Graphics.COLOR_WHITE : Graphics.COLOR_BLACK;
        mDim = back == Graphics.COLOR_BLACK ? Graphics.COLOR_LT_GRAY : Graphics.COLOR_DK_GRAY;
        dc.setColor(mFront, mBack);
        dc.clear();
        if (dc has :setAntiAlias) { dc.setAntiAlias(true); }
        var settings = System.getDeviceSettings();
        var whole = dc.getWidth() * 10 >= settings.screenWidth * 9
            && dc.getHeight() * 10 >= settings.screenHeight * 9;
        if (whole) {
            drawWhole(dc, field, now);
        } else {
            drawShared(dc, field, now);
        }
    }

    // What the screen says with no lift: the update it needs, the choice on its way, nobody answering
    // it, the phone out of reach, Veloq not heard since the screen opened, ended on the phone, or
    // no lift yet. The phone's reach comes before anything about Veloq, since nothing can be heard
    // across a link that is not there.
    function waitingText(starts as Starts, over as Boolean, now as Number, newer as Boolean,
            linked as Boolean, heard as Boolean) as ResourceId {
        if (newer) { return Rez.Strings.UpdateField; }
        if (starts.starting(now)) { return Rez.Strings.Starting; }
        if (starts.unanswered(now)) { return Rez.Strings.NoAnswer; }
        if (!linked) { return Rez.Strings.PhoneAway; }
        if (!heard) { return Rez.Strings.OpenVeloq; }
        return over ? Rez.Strings.Over : Rez.Strings.Waiting;
    }

    // The hint under waitingText, or null while the choice is on its way and there is nothing to add.
    function waitingHint(starts as Starts, over as Boolean, now as Number, newer as Boolean,
            linked as Boolean) as ResourceId or Null {
        if (newer) { return Rez.Strings.UpdateFieldHint; }
        if (starts.starting(now)) { return null; }
        if (starts.unanswered(now)) { return Rez.Strings.NoAnswerHint; }
        return linked ? Rez.Strings.WaitingHint : Rez.Strings.PhoneAwayHint;
    }

    // What the clock's place says: START to press while the timer is off, Paused while it is held,
    // else the time.
    function head(state as Number, secs as Number) as String {
        if (state == Activity.TIMER_STATE_OFF) { return text(Rez.Strings.PressStart); }
        if (paused(state)) { return text(Rez.Strings.Paused); }
        return clock(secs);
    }

    // The timer is held, by the pause or by the stop that waits for a save or a resume.
    static function paused(state as Number) as Boolean {
        return state == Activity.TIMER_STATE_PAUSED || state == Activity.TIMER_STATE_STOPPED;
    }

    // When a lift was taken, as the time of day, with the day and month first when it was not today.
    // `began` is epoch seconds and 0 says it was not kept, which leaves the text empty.
    function startedText(began as Number, now as Number) as String {
        if (began <= 0) { return ""; }
        var at = Time.Gregorian.info(new Time.Moment(began), Time.FORMAT_SHORT);
        var today = Time.Gregorian.info(new Time.Moment(now), Time.FORMAT_SHORT);
        var same = at.day == today.day && at.month == today.month && now - began < 86400;
        return Lang.format(text(Rez.Strings.StartedAt),
            [stamp(at.hour as Number, at.min as Number, at.day as Number, at.month as Number, same)]);
    }

    static function stamp(hour as Number, minute as Number, day as Number, month as Number, today as Boolean) as String {
        var time = hour.format("%02d") + ":" + minute.format("%02d");
        return today ? time : day + "." + month + " " + time;
    }

    // What the screen says outside the lift role, whatever lift the watch still holds.
    function otherRoleText(field as LiftField) as ResourceId {
        return field.mRole == Lift.ROLE_SECTIONS ? Rez.Strings.SectionsOff : Rez.Strings.SectionsOnly;
    }

    // The build on the watch, on the screens that wait, so a tester can tell which one is installed.
    function versionLine(dc as Dc) as Void {
        line(dc, 0.72, text(Rez.Strings.Version) + " " + FieldVersion.VALUE, "", [Graphics.FONT_XTINY], mDim);
    }

    function drawWhole(dc as Dc, field as LiftField, now as Number) as Void {
        var lift = field.mLift;
        mSize = dc.getWidth() < dc.getHeight() ? dc.getWidth() : dc.getHeight();
        mPen = mSize / 40 < 4 ? 4 : mSize / 40;
        if (field.mWorkout != null && !field.inLift()) {
            drawWorkout(dc, field);
        } else if (field.mRole == Lift.ROLE_SECTIONS && field.mSections.shows) {
            drawRun(dc, field, now);
        } else if (!field.inLift()) {
            status(dc, field, 0.21, head(field.mTimerState, field.mElapsedMs / 1000));
            line(dc, 0.44, text(otherRoleText(field)), "", [Graphics.FONT_SMALL, Graphics.FONT_TINY, Graphics.FONT_XTINY], mFront);
            versionLine(dc);
        } else if (!lift.live()) {
            status(dc, field, 0.21, head(field.mTimerState, field.mElapsedMs / 1000));
            lineWhole(dc, 0.44, text(waitingText(field.mStarts, field.mOver, now, field.mNewer, field.reachable(), field.heard())), [Graphics.FONT_SMALL, Graphics.FONT_TINY, Graphics.FONT_XTINY], mFront);
            var hint = waitingHint(field.mStarts, field.mOver, now, field.mNewer, field.reachable());
            if (hint != null) {
                lineWhole(dc, 0.58, text(hint), [Graphics.FONT_XTINY], mFront);
            }
            if (field.mLoose.size() > 0) {
                lineWhole(dc, 0.72, field.mLoose.size().toString() + " " + text(Rez.Strings.LapsKept), [Graphics.FONT_XTINY], mFront);
            }
            versionLine(dc);
        } else if (lift.finished() && lift.doneCount() == 0) {
            status(dc, field, 0.21, head(field.mTimerState, field.mElapsedMs / 1000));
            lineWhole(dc, 0.44, text(Rez.Strings.NoSets), [Graphics.FONT_SMALL, Graphics.FONT_TINY, Graphics.FONT_XTINY], mFront);
            var since = startedText(lift.began, now);
            if (since.length() > 0) {
                line(dc, 0.58, since, "", [Graphics.FONT_XTINY], mFront);
            }
        } else if (lift.finished()) {
            ring(dc, 1.0, Graphics.COLOR_GREEN);
            lineWhole(dc, 0.27, text(Rez.Strings.AllDone), [Graphics.FONT_SMALL, Graphics.FONT_TINY, Graphics.FONT_XTINY], mFront);
            line(dc, 0.44, clock(field.mElapsedMs / 1000), "", [Graphics.FONT_NUMBER_MEDIUM, Graphics.FONT_NUMBER_MILD], mFront);
            lineWhole(dc, 0.60, text(Rez.Strings.SaveHint), [Graphics.FONT_TINY, Graphics.FONT_XTINY], mFront);
            if (field.mAverageHeartRate > 0) {
                line(dc, 0.72, text(Rez.Strings.AvgHr) + " " + field.mAverageHeartRate, "", [Graphics.FONT_TINY, Graphics.FONT_XTINY], mFront);
            }
        } else if (lift.resting) {
            drawRest(dc, field, now);
        } else {
            drawSet(dc, field);
        }
        phone(dc, mSize / 2, (mSize * 0.105).toNumber(), (mSize * 0.065).toNumber(), field.phoneState(), field.mOutbox.size());
    }

    // The run screen: the ring for how far through a section, the head, then the slots at their
    // fixed heights. A slot with no text is left blank.
    function drawRun(dc as Dc, field as LiftField, now as Number) as Void {
        var state = field.runState(now);
        drawRows(dc, field, mRun.rows(state), state["frac"] as Float);
    }

    // The workout in hand: the same slots as a run, with the ring for how far through the step.
    function drawWorkout(dc as Dc, field as LiftField) as Void {
        var w = field.mWorkout as Workout;
        var seconds = field.mElapsedMs / 1000;
        drawRows(dc, field, mWorkoutScreen.rows(w, seconds, field.mMetres, field.mLive, Face.paused(field.mTimerState)),
            field.stepFraction());
    }

    // Five rows at the run screen's heights under a head.
    function drawRows(dc as Dc, field as LiftField, rows as Array, fraction as Float) as Void {
        ring(dc, fraction, Graphics.COLOR_BLUE);
        status(dc, field, RunScreen.HEAD_AT, (rows[0] as Array)[RunScreen.ROW_TEXT] as String);
        var centres = RunScreen.centres(mSize);
        var measure = new DcMeasure(dc);
        for (var i = 0; i < centres.size(); i++) {
            var row = rows[i + 1] as Array;
            var value = row[RunScreen.ROW_TEXT] as String;
            if (value.length() == 0) { continue; }
            var at = centres[i] as Number;
            var half = dc.getFontHeight((RunScreen.BANDS[i] as Array)[0]) / 2;
            drawFit(dc, mSize / 2, at, RunScreen.fit(measure, row, RunScreen.room(mSize, at, half, mPen)),
                (row[RunScreen.ROW_ROLE] as Number) == 1 ? mDim : mFront);
        }
    }

    // A run in a shared layout: two lines when there is height for them, else one.
    function drawRunShared(dc as Dc, field as LiftField, now as Number, w as Number, h as Number,
            face as Number, flags as Number) as Void {
        drawLines(dc, mRun.shared(field.runState(now)), w, h, face, flags);
    }

    // A workout in a shared layout, as a run is.
    function drawWorkoutShared(dc as Dc, field as LiftField, w as Number, h as Number, face as Number,
            flags as Number) as Void {
        drawLines(dc, mWorkoutScreen.shared(field.mWorkout as Workout, field.mElapsedMs / 1000, field.mMetres),
            w, h, face, flags);
    }

    // Two lines when there is height for them, else the one that stands alone.
    function drawLines(dc as Dc, lines as Array, w as Number, h as Number, face as Number, flags as Number) as Void {
        var second = lines[1];
        var two = second != null
            && h >= dc.getFontHeight(Graphics.FONT_SMALL) + dc.getFontHeight(Graphics.FONT_MEDIUM);
        if (two) {
            boxed(dc, w / 2, h * 3 / 10, lines[0] as String, "", [Graphics.FONT_SMALL, Graphics.FONT_TINY, Graphics.FONT_XTINY], sharedRoom(w, h, face, flags, h * 3 / 10, dc.getFontHeight(Graphics.FONT_SMALL) / 2), mFront);
            boxed(dc, w / 2, h * 7 / 10, second as String, "", [Graphics.FONT_MEDIUM, Graphics.FONT_SMALL, Graphics.FONT_TINY], sharedRoom(w, h, face, flags, h * 7 / 10, dc.getFontHeight(Graphics.FONT_MEDIUM) / 2), mFront);
        } else {
            boxed(dc, w / 2, h / 2, lines[2] as String, "", [Graphics.FONT_MEDIUM, Graphics.FONT_SMALL, Graphics.FONT_TINY, Graphics.FONT_XTINY], sharedRoom(w, h, face, flags, h / 2, dc.getFontHeight(Graphics.FONT_MEDIUM) / 2), mFront);
        }
    }

    function drawSet(dc as Dc, field as LiftField) as Void {
        var lift = field.mLift;
        var set = lift.current() as Array;
        ring(dc, progress(lift), Graphics.COLOR_GREEN);
        status(dc, field, 0.21, head(field.mTimerState, field.mElapsedMs / 1000));
        line(dc, 0.33, set[Lift.SET_NAME] as String, side(set), [Graphics.FONT_SMALL, Graphics.FONT_TINY, Graphics.FONT_XTINY], mFront);
        line(dc, 0.47, set[Lift.SET_TARGET] as String, "", [Graphics.FONT_LARGE, Graphics.FONT_MEDIUM, Graphics.FONT_SMALL], mFront);
        line(dc, 0.61, setLine(lift), "", [Graphics.FONT_TINY, Graphics.FONT_XTINY], mFront);
        var rows = countRows(lift);
        rows.addAll(setRows(lift));
        var tiny = dc.getFontHeight(Graphics.FONT_TINY);
        drawStack(dc, rows, setStack(mSize, tiny, rowHeights(dc, rows)));
    }

    // The heights of the rows' first fonts, in order.
    function rowHeights(dc as Dc, rows as Array) as Array {
        var heights = [];
        for (var i = 0; i < rows.size(); i++) {
            heights.add(dc.getFontHeight(((rows[i] as Array)[3] as Array)[0]));
        }
        return heights;
    }

    // Draws the rows that fit, each at the centre its band was given. Rows with no band are dropped,
    // and so is a last-time line that fits in no font, whole or as its figure.
    function drawStack(dc as Dc, rows as Array, centres as Array) as Void {
        var measure = new DcMeasure(dc);
        for (var i = 0; i < centres.size(); i++) {
            var row = rows[i] as Array;
            var fonts = row[3] as Array;
            var at = centres[i] as Number;
            var shown = rowFit(measure, row, roomAt(dc, at, fonts[0]));
            if (shown != null) {
                drawFit(dc, mSize / 2, at, shown as Array, row[4] as Number);
            }
        }
    }

    // The count of sets done over the lift's total, "3/12". It has no row of its own: it rides on the
    // set line while working and beside the rest word while resting, so the rows that stack keep room.
    function countText(lift as Lift) as String {
        return Lang.format(text(Rez.Strings.DoneOf), [lift.doneCount(), lift.total()]);
    }

    // The count in words on its own row, only when several exercises make it worth a line: one
    // exercise already says its count in "Set 2 of 3".
    function countRows(lift as Lift) as Array {
        if (lift.exercises() < 2) { return []; }
        return [restRow(countText(lift), "", 0.0, [Graphics.FONT_XTINY], mDim)];
    }

    // The set-of line while working: the set's place in its exercise, "Set 2 of 3".
    // Until the first set ends it says how to end it, since LAP both ends a set and starts the next.
    function setLine(lift as Lift) as String {
        if (lift.doneCount() == 0) { return text(Rez.Strings.LapEnds); }
        var set = lift.current() as Array;
        return Lang.format(text(Rez.Strings.SetOf), [set[Lift.SET_PLACE], set[Lift.SET_OF]]);
    }

    // The lines under the set in hand, top to bottom: up to three sets ahead, then the last time.
    // The last time is the row that gives way first when the face is short of room. Each row is
    // [text, keep, at, fonts, colour, figure] as in restRows, and `at` is unused because the rows stack.
    function setRows(lift as Lift) as Array {
        var set = lift.current() as Array;
        var rows = [];
        for (var i = lift.index + 1; i < lift.sets.size() && i <= lift.index + 3; i++) {
            var after = lift.sets[i] as Array;
            var same = after[Lift.SET_EXERCISE] == (lift.sets[i - 1] as Array)[Lift.SET_EXERCISE];
            rows.add(restRow(same ? "" : after[Lift.SET_NAME] as String, later(after, same), 0.0, [Graphics.FONT_XTINY], mDim));
        }
        if (Lift.hasLast(set)) {
            rows.add(lastTimeRow(set));
        }
        return rows;
    }

    // The bands under the set-of line, whose own centre is at 61 % of the face.
    static function setStack(size as Number, lineHeight as Number, heights as Array) as Array {
        return stack(size, (size * 0.61).toNumber() + lineHeight / 2, heights);
    }

    function drawRest(dc as Dc, field as LiftField, now as Number) as Void {
        var lift = field.mLift;
        var open = lift.restEnd == 0;
        if (open) {
            ring(dc, progress(lift), Graphics.COLOR_GREEN);
        } else {
            var span = lift.restEnd - lift.restStart;
            ring(dc, span <= 0 ? 1.0 : (now - lift.restStart).toFloat() / span, Graphics.COLOR_ORANGE);
        }
        var rows = restRows(lift, now);
        var label = rows[0] as Array;
        status(dc, field, label[2] as Float, label[0] as String);
        var time = rows[1] as Array;
        if (paused(field.mTimerState)) {
            time = restRow(text(Rez.Strings.Paused), "", time[2] as Float, [Graphics.FONT_LARGE, Graphics.FONT_MEDIUM, Graphics.FONT_SMALL], mFront);
        }
        var timeFonts = time[3] as Array;
        line(dc, time[2] as Float, time[0] as String, time[1] as String, timeFonts, time[4] as Number);
        var under = countRows(lift);
        under.addAll(rows.slice(2, null) as Array);
        drawStack(dc, under, restStack(mSize, dc.getFontHeight(timeFonts[0]), rowHeights(dc, under)));
    }

    // The lines the rest screen draws, top to bottom. Each row is [text, keep, at, fonts, colour,
    // figure]: `at` is the fraction of the face's height, and `keep` is never cut to fit. The first
    // row is the rest word with the count, which the status row draws beside the heart rate, above
    // the clock. The clock sits at its fraction, and the rows after it stack under it, so their `at`
    // is unused.
    function restRows(lift as Lift, now as Number) as Array {
        var set = lift.current() as Array;
        var open = lift.restEnd == 0;
        var over = lift.restOver(now);
        var rows = [];
        rows.add(restRow(text(Rez.Strings.Rest), "", 0.21, [Graphics.FONT_TINY], mFront));
        rows.add(restRow(restClock(lift, now), "", 0.38, [Graphics.FONT_NUMBER_MEDIUM, Graphics.FONT_NUMBER_MILD], open || over > 0 ? Graphics.COLOR_ORANGE : mFront));
        if (open || lift.restLeft(now) == 0) {
            rows.add(restRow(text(Rez.Strings.LapStarts), "", 0.0, [Graphics.FONT_TINY, Graphics.FONT_XTINY], mFront));
        }
        var around = nextAround();
        rows.add(restRow((around[0] as String) + (set[Lift.SET_NAME] as String), side(set) + (around[1] as String), 0.0, [Graphics.FONT_SMALL, Graphics.FONT_TINY, Graphics.FONT_XTINY], mFront));
        rows.add(restRow(set[Lift.SET_TARGET] as String, "", 0.0, [Graphics.FONT_MEDIUM, Graphics.FONT_SMALL, Graphics.FONT_TINY], mFront));
        if (Lift.hasLast(set)) {
            rows.add(lastTimeRow(set));
        }
        for (var i = lift.index + 1; i < lift.sets.size() && i <= lift.index + 3; i++) {
            var after = lift.sets[i] as Array;
            var same = after[Lift.SET_EXERCISE] == (lift.sets[i - 1] as Array)[Lift.SET_EXERCISE];
            rows.add(restRow(same ? "" : after[Lift.SET_NAME] as String, later(after, same), 0.0, [Graphics.FONT_XTINY], mDim));
        }
        return rows;
    }

    // The rest clock: counting down while time is left, then up past zero as the phone does, with a
    // plus sign. An open rest counts up from its start.
    function restClock(lift as Lift, now as Number) as String {
        if (lift.restEnd == 0) { return clock(lift.restSoFar(now)); }
        var over = lift.restOver(now);
        return over > 0 ? "+" + clock(over) : clock(lift.restLeft(now));
    }

    function restRow(value as String, keep as String, at as Float, fonts as Array, colour as Number) as Array {
        return [value, keep, at, fonts, colour, false];
    }

    // The last-time line of the set in hand, its figure held whole: the row is drawn by figureFit,
    // so its words go before its figure does, and the figure is never cut.
    function lastTimeRow(set as Array) as Array {
        var last = set[Lift.SET_LAST] as String;
        return [Lang.format(text(Rez.Strings.LastTime), [last]), last, 0.0, [Graphics.FONT_XTINY], mDim, true];
    }

    // The text the NextSet format puts before and after the set's name, in the field's language.
    // Both are empty when the format has no name in it.
    function nextAround() as Array {
        var format = text(Rez.Strings.NextSet);
        var at = format.find("$1$");
        if (at == null) { return ["", ""]; }
        return [format.substring(0, at), format.substring(at + 3, format.length())];
    }

    // The rest lines under the clock, each band as tall as its first font, so a line drawn in a
    // smaller font still clears its neighbours. A band that would pass 92 % of the face is dropped
    // with the bands after it, which keeps the foot of the face clear of the ring. Returns the
    // centre of each band that is kept.
    static function restStack(size as Number, clockHeight as Number, heights as Array) as Array {
        return stack(size, (size * 0.38).toNumber() + clockHeight / 2, heights);
    }

    // The same, from the foot of the line above, at `edge`.
    static function stack(size as Number, start as Number, heights as Array) as Array {
        var gap = size / 50;
        var edge = start;
        var bottom = size * 92 / 100;
        var centres = [];
        for (var i = 0; i < heights.size(); i++) {
            var height = heights[i] as Number;
            var top = edge + gap;
            if (top + height > bottom) { break; }
            centres.add(top + height / 2);
            edge = top + height;
        }
        return centres;
    }

    function drawShared(dc as Dc, field as LiftField, now as Number) as Void {
        var lift = field.mLift;
        var w = dc.getWidth();
        var h = dc.getHeight();
        var flags = field.obscurity();
        var face = System.getDeviceSettings().screenWidth;
        var placed = sharedMark(w, h, face, flags);
        var mark = placed[1] as Number;
        phone(dc, placed[0] as Number, h / 2, mark, field.phoneState(), field.mOutbox.size());
        if (field.mWorkout != null && !field.inLift()) {
            drawWorkoutShared(dc, field, w, h, face, flags);
            return;
        }
        if (field.mRole == Lift.ROLE_SECTIONS && field.mSections.shows) {
            drawRunShared(dc, field, now, w, h, face, flags);
            return;
        }
        var text1 = null;
        var text2 = null;
        var keep = "";
        var colour = mFront;
        if (!field.inLift()) {
            text1 = text(otherRoleText(field));
        } else if (!lift.live()) {
            text1 = text(waitingText(field.mStarts, field.mOver, now, field.mNewer, field.reachable(), field.heard()));
        } else if (lift.finished() && lift.doneCount() == 0) {
            text1 = text(Rez.Strings.NoSets);
        } else if (lift.finished()) {
            text1 = text(Rez.Strings.AllDone);
            text2 = text(Rez.Strings.SaveHint);
        } else if (lift.resting) {
            var open = lift.restEnd == 0;
            text1 = restSharedLine(field.mTimerState, restClock(lift, now));
            colour = open || lift.restOver(now) > 0 ? Graphics.COLOR_ORANGE : mFront;
            boxed(dc, w / 2, h / 2, text1, "", [Graphics.FONT_MEDIUM, Graphics.FONT_SMALL, Graphics.FONT_TINY, Graphics.FONT_XTINY], sharedRoom(w, h, face, flags, h / 2, dc.getFontHeight(Graphics.FONT_MEDIUM) / 2), colour);
            return;
        } else {
            var set = lift.current() as Array;
            text1 = set[Lift.SET_NAME] as String;
            keep = side(set);
            text2 = set[Lift.SET_TARGET] as String;
        }
        var two = text2 != null
            && h >= dc.getFontHeight(Graphics.FONT_SMALL) + dc.getFontHeight(Graphics.FONT_MEDIUM);
        if (two) {
            boxed(dc, w / 2, h * 3 / 10, text1 as String, keep, [Graphics.FONT_SMALL, Graphics.FONT_TINY, Graphics.FONT_XTINY], sharedRoom(w, h, face, flags, h * 3 / 10, dc.getFontHeight(Graphics.FONT_SMALL) / 2), colour);
            boxed(dc, w / 2, h * 7 / 10, text2 as String, "", [Graphics.FONT_MEDIUM, Graphics.FONT_SMALL, Graphics.FONT_TINY], sharedRoom(w, h, face, flags, h * 7 / 10, dc.getFontHeight(Graphics.FONT_MEDIUM) / 2), colour);
        } else {
            boxed(dc, w / 2, h / 2, text1 as String, text2 == null ? keep : keep + " " + text2, [Graphics.FONT_SMALL, Graphics.FONT_TINY, Graphics.FONT_XTINY], sharedRoom(w, h, face, flags, h / 2, dc.getFontHeight(Graphics.FONT_SMALL) / 2), colour);
        }
    }

    // Where a shared field sits on the round face, from the flags it is told of: its left and top
    // edge in the face's own coordinates. A side with its flag alone is flush with that edge, one
    // with both or neither is centred.
    static function fieldLeft(w as Number, face as Number, flags as Number) as Number {
        var left = (flags & WatchUi.DataField.OBSCURE_LEFT) != 0;
        var right = (flags & WatchUi.DataField.OBSCURE_RIGHT) != 0;
        if (left && !right) { return 0; }
        if (right && !left) { return face - w; }
        return (face - w) / 2;
    }

    static function fieldTop(h as Number, face as Number, flags as Number) as Number {
        var top = (flags & WatchUi.DataField.OBSCURE_TOP) != 0;
        var bottom = (flags & WatchUi.DataField.OBSCURE_BOTTOM) != 0;
        if (top && !bottom) { return 0; }
        if (bottom && !top) { return face - h; }
        return (face - h) / 2;
    }

    // The glass a shared field has over the rows y - half to y + half, as [left, right] in the
    // field's own coordinates: the chord of the round face at the row farthest from its centre,
    // less a margin for the ring, and never outside the field.
    static function glass(w as Number, h as Number, face as Number, flags as Number, y as Number,
            half as Number) as Array {
        var c = face / 2;
        var far = (fieldTop(h, face, flags) + y - c).abs() + half;
        if (far >= c) { return [w / 2, w / 2]; }
        var chord = Math.sqrt(c * c - far * far).toNumber() - face / SHARED_MARGIN;
        var left = c - chord - fieldLeft(w, face, flags);
        var right = c + chord - fieldLeft(w, face, flags);
        return [left < 0 ? 0 : left, right > w ? w : right];
    }

    // The phone mark of a shared field as [centre x, height, right edge]: its centre and height,
    // and the edge of the room its count takes beside it, all inside the glass at its rows.
    static function sharedMark(w as Number, h as Number, face as Number, flags as Number) as Array {
        var mark = h / 3 > 24 ? 24 : h / 3;
        var span = glass(w, h, face, flags, h / 2, mark / 2);
        var phoneWidth = mark * 6 / 10;
        var count = mark * 3 / 4;
        var centre = (span[1] as Number) - count - phoneWidth / 2;
        return [centre, mark, centre + phoneWidth / 2 + count];
    }

    // The width a line centred in the field at row y may fill, a font of half its height: the glass
    // there, and the mark's room on its side held back on both, so the line stays centred.
    static function sharedRoom(w as Number, h as Number, face as Number, flags as Number, y as Number,
            half as Number) as Number {
        var span = glass(w, h, face, flags, y, half);
        var placed = sharedMark(w, h, face, flags);
        var markLeft = (placed[0] as Number) - (placed[1] as Number) * 3 / 10 - 4;
        var reach = w / 2 - (span[0] as Number);
        var rightReach = (span[1] as Number) - w / 2;
        if (rightReach < reach) { reach = rightReach; }
        if (markLeft - w / 2 < reach) { reach = markLeft - w / 2; }
        return reach < 0 ? 0 : reach * 2;
    }

    // The rest in a shared layout: the word and the count, or Paused while the timer is held. It is
    // drawn in a font with letters, since the number fonts have none.
    function restShared(state as Number, secs as Number) as String {
        return restSharedLine(state, clock(secs));
    }

    function restSharedLine(state as Number, clockText as String) as String {
        if (paused(state)) { return text(Rez.Strings.Paused); }
        return text(Rez.Strings.Rest) + " " + clockText;
    }

    // A head before the heart rate, the elapsed time or the rest's word, and the heart rate, centred
    // in one row. A head of "" leaves the heart rate alone.
    function status(dc as Dc, field as LiftField, at as Float, head as String) as Void {
        var font = Graphics.FONT_TINY;
        var y = (mSize * at).toNumber();
        var bpm = field.mHeartRate > 0 ? field.mHeartRate.toString() : "--";
        var heart = dc.getFontHeight(font) * 6 / 10;
        var gap = head.length() > 0 ? heart : 0;
        var width = dc.getTextWidthInPixels(head, font) + gap + heart + 4 + dc.getTextWidthInPixels(bpm, font);
        var x = (mSize - width) / 2;
        dc.setColor(mFront, Graphics.COLOR_TRANSPARENT);
        if (head.length() > 0) {
            dc.drawText(x, y, font, head, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
            x += dc.getTextWidthInPixels(head, font) + gap;
        }
        heartMark(dc, x + heart / 2, y, heart);
        dc.setColor(mFront, Graphics.COLOR_TRANSPARENT);
        dc.drawText(x + heart + 4, y, font, bpm, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    function heartMark(dc as Dc, x as Number, y as Number, size as Number) as Void {
        var r = size / 4;
        dc.setColor(Graphics.COLOR_RED, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(x - r, y - r / 2, r);
        dc.fillCircle(x + r, y - r / 2, r);
        dc.fillPolygon([[x - 2 * r, y - r / 4], [x + 2 * r, y - r / 4], [x, y + 2 * r]]);
    }

    // The phone mark, the same place every time, told apart by shape as well as colour: a solid
    // phone when it answers, an outline with the count while presses wait, an outline struck
    // through when it does not answer.
    function phone(dc as Dc, x as Number, y as Number, height as Number, state as Number, waiting as Number) as Void {
        var w = height * 6 / 10;
        var left = x - w / 2;
        var top = y - height / 2;
        var radius = w / 4;
        dc.setPenWidth(2);
        if (state == PHONE_CONNECTED) {
            dc.setColor(Graphics.COLOR_GREEN, Graphics.COLOR_TRANSPARENT);
            dc.fillRoundedRectangle(left, top, w, height, radius);
            dc.setColor(mBack, Graphics.COLOR_TRANSPARENT);
            dc.fillCircle(x, top + height - radius - 1, radius / 2 + 1);
        } else if (state == PHONE_SENDING) {
            dc.setColor(Graphics.COLOR_BLUE, Graphics.COLOR_TRANSPARENT);
            dc.drawRoundedRectangle(left, top, w, height, radius);
            dc.drawText(left + w + 3, y, Graphics.FONT_XTINY, waiting.toString(),
                Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
        } else {
            dc.setColor(Graphics.COLOR_RED, Graphics.COLOR_TRANSPARENT);
            dc.drawRoundedRectangle(left, top, w, height, radius);
            dc.setPenWidth(3);
            dc.drawLine(left - 3, top + height + 2, left + w + 3, top - 2);
        }
        dc.setPenWidth(1);
    }

    // The ring round the edge, filled clockwise from the top.
    function ring(dc as Dc, fraction as Float, colour as Number) as Void {
        var c = mSize / 2;
        var r = c - mPen / 2 - 1;
        dc.setPenWidth(mPen);
        dc.setColor(Graphics.COLOR_DK_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(c, c, r);
        if (fraction > 0) {
            dc.setColor(colour, Graphics.COLOR_TRANSPARENT);
            if (fraction >= 1) {
                dc.drawCircle(c, c, r);
            } else {
                var end = 90 - (360 * fraction).toNumber();
                dc.drawArc(c, c, r, Graphics.ARC_CLOCKWISE, 90, end < 0 ? end + 360 : end);
            }
        }
        dc.setPenWidth(1);
    }

    function progress(lift as Lift) as Float {
        var total = lift.total();
        return total == 0 ? 0.0 : lift.doneCount().toFloat() / total;
    }

    function name(set as Array) as String { return (set[Lift.SET_NAME] as String) + side(set); }

    function side(set as Array) as String {
        var which = set[Lift.SET_SIDE];
        if ("left".equals(which)) { return " · " + text(Rez.Strings.Left); }
        if ("right".equals(which)) { return " · " + text(Rez.Strings.Right); }
        return "";
    }

    // A later set after its name: the side and target, the side alone standing for the name
    // when the set is of the same exercise.
    function later(set as Array, same as Boolean) as String {
        var sided = side(set);
        var target = set[Lift.SET_TARGET] as String;
        if (!same) { return sided + " " + target; }
        return sided.length() > 0 ? sided.substring(3, sided.length()) + " " + target : target;
    }

    // One centred line at a height of the round face, within the width the face has there.
    function line(dc as Dc, at as Float, value as String, keep as String, fonts as Array, colour as Number) as Void {
        var y = (mSize * at).toNumber();
        boxed(dc, mSize / 2, y, value, keep, fonts, roomAt(dc, y, fonts[0]), colour);
    }

    // The width a line centred at y may fill: the chord of the face there, less the ring and a margin.
    function roomAt(dc as Dc, y as Number, font as Graphics.FontType) as Number {
        var c = mSize / 2;
        var far = (y - c).abs() + dc.getFontHeight(font) / 2;
        return far >= c ? 0 : (2 * Math.sqrt(c * c - far * far)).toNumber() - 2 * mPen - mSize / 25;
    }

    // A long text shortens before it shrinks: each font is tried whole, then with `value` cut to
    // no less than ten characters, before the next smaller one. `keep` is never cut.
    function boxed(dc as Dc, x as Number, y as Number, value as String, keep as String, fonts as Array, room as Number, colour as Number) as Void {
        drawFit(dc, x, y, fitText(new DcMeasure(dc), value, keep, fonts, room), colour);
    }

    // A line of words that is never cut while a smaller font holds it whole.
    function lineWhole(dc as Dc, at as Float, value as String, fonts as Array, colour as Number) as Void {
        var y = (mSize * at).toNumber();
        drawFit(dc, mSize / 2, y, fitWhole(new DcMeasure(dc), value, fonts, roomAt(dc, y, fonts[0])), colour);
    }

    // The first font the whole text fits in, else fitText's cut in the fonts given.
    static function fitWhole(measure as Measure, value as String, fonts as Array, room as Number) as Array {
        for (var i = 0; i < fonts.size(); i++) {
            if (measure.width(value, fonts[i]) <= room) { return [value, fonts[i]]; }
        }
        return fitText(measure, value, "", fonts, room);
    }

    function drawFit(dc as Dc, x as Number, y as Number, shown as Array, colour as Number) as Void {
        dc.setColor(colour, Graphics.COLOR_TRANSPARENT);
        dc.drawText(x, y, shown[1] as Graphics.FontType, shown[0] as String, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    // What a row shows in `room`, as [text, font], or null when the row is dropped. A last-time row
    // is figureFit, every other row is fitText.
    static function rowFit(measure as Measure, row as Array, room as Number) as Array or Null {
        var fonts = row[3] as Array;
        if (row[5] as Boolean) {
            return figureFit(measure, row[0] as String, row[1] as String, fonts, room);
        }
        return fitText(measure, row[0] as String, row[1] as String, fonts, room);
    }

    // The text a line shows in `room`, as [text, font], by the rule `boxed` describes. When nothing
    // fits, `keep` is shown in the smallest font.
    static function fitText(measure as Measure, value as String, keep as String, fonts as Array, room as Number) as Array {
        var font = fonts[fonts.size() - 1];
        var shown = null;
        for (var i = 0; i < fonts.size() && shown == null; i++) {
            if (measure.width(value + keep, fonts[i]) <= room) {
                shown = value + keep;
                font = fonts[i];
            } else {
                var least = i == fonts.size() - 1 ? 1 : 10;
                for (var n = value.length() - 1; n >= least && shown == null; n--) {
                    var short = value.substring(0, n) + "…" + keep;
                    if (measure.width(short, fonts[i]) <= room) {
                        shown = short;
                        font = fonts[i];
                    }
                }
            }
        }
        if (shown == null) { shown = keep; }
        return [shown, font];
    }

    // A last-time line, `whole` with its figure, which is never cut: the whole line in the first
    // font it fits, else the figure alone in the first font it fits, else nothing, so the line is
    // dropped. Returns [text, font], or null.
    static function figureFit(measure as Measure, whole as String, figure as String, fonts as Array, room as Number) as Array or Null {
        for (var i = 0; i < fonts.size(); i++) {
            if (measure.width(whole, fonts[i]) <= room) { return [whole, fonts[i]]; }
        }
        for (var j = 0; j < fonts.size(); j++) {
            if (measure.width(figure, fonts[j]) <= room) { return [figure, fonts[j]]; }
        }
        return null;
    }

    static function clock(secs as Number) as String {
        var h = secs / 3600;
        var m = secs / 60 % 60;
        var s = secs % 60;
        if (h > 0) { return h + ":" + m.format("%02d") + ":" + s.format("%02d"); }
        return m + ":" + s.format("%02d");
    }
}

// The width a string takes in a font. The face measures with its Dc; a test measures with a model,
// so the rule for what fits is checked without a device.
class Measure {
    function initialize() {}

    function width(text as String, font as Graphics.FontType) as Number { return 0; }
}

class DcMeasure extends Measure {
    var mDc as Dc;

    function initialize(dc as Dc) {
        Measure.initialize();
        mDc = dc;
    }

    function width(text as String, font as Graphics.FontType) as Number {
        return mDc.getTextWidthInPixels(text, font);
    }
}

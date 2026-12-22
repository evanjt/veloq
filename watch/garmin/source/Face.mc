import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;
import Toybox.System;
import Toybox.WatchUi;

// Draws the field. As the only field on a round face it shows the whole lift. In a shared layout
// it shows the set in hand or the rest.
class Face {
    var mStrings as Dictionary = {};
    var mFront as Number = Graphics.COLOR_WHITE;
    var mBack as Number = Graphics.COLOR_BLACK;
    var mDim as Number = Graphics.COLOR_LT_GRAY;
    var mSize as Number = 260;
    var mPen as Number = 6;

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

    function drawWhole(dc as Dc, field as LiftField, now as Number) as Void {
        var lift = field.mLift;
        mSize = dc.getWidth() < dc.getHeight() ? dc.getWidth() : dc.getHeight();
        mPen = mSize / 40 < 4 ? 4 : mSize / 40;
        if (!lift.hasPlan()) {
            status(dc, field, 0.21, true);
            line(dc, 0.44, text(Rez.Strings.Waiting), "", [Graphics.FONT_SMALL, Graphics.FONT_TINY, Graphics.FONT_XTINY], mFront);
            line(dc, 0.58, text(Rez.Strings.WaitingHint), "", [Graphics.FONT_XTINY], mFront);
        } else if (lift.finished()) {
            ring(dc, 1.0, Graphics.COLOR_GREEN);
            line(dc, 0.27, text(Rez.Strings.AllDone), "", [Graphics.FONT_SMALL, Graphics.FONT_TINY, Graphics.FONT_XTINY], mFront);
            line(dc, 0.44, clock(field.mElapsedMs / 1000), "", [Graphics.FONT_NUMBER_MEDIUM, Graphics.FONT_NUMBER_MILD], mFront);
            line(dc, 0.61, text(Rez.Strings.Sets) + " " + lift.doneCount(), "", [Graphics.FONT_TINY, Graphics.FONT_XTINY], mFront);
            if (field.mAverageHeartRate > 0) {
                line(dc, 0.71, text(Rez.Strings.AvgHr) + " " + field.mAverageHeartRate, "", [Graphics.FONT_TINY, Graphics.FONT_XTINY], mFront);
            }
        } else if (lift.resting) {
            drawRest(dc, field, now);
        } else {
            drawSet(dc, field);
        }
        phone(dc, mSize / 2, (mSize * 0.105).toNumber(), (mSize * 0.065).toNumber(), field.phoneState(), field.mOutbox.size());
    }

    function drawSet(dc as Dc, field as LiftField) as Void {
        var lift = field.mLift;
        var set = lift.current() as Array;
        ring(dc, progress(lift), Graphics.COLOR_GREEN);
        status(dc, field, 0.21, true);
        line(dc, 0.33, set[Lift.SET_NAME] as String, side(set), [Graphics.FONT_SMALL, Graphics.FONT_TINY, Graphics.FONT_XTINY], mFront);
        line(dc, 0.47, set[Lift.SET_TARGET] as String, "", [Graphics.FONT_LARGE, Graphics.FONT_MEDIUM, Graphics.FONT_SMALL], mFront);
        line(dc, 0.61, Lang.format(text(Rez.Strings.SetOf), [set[Lift.SET_PLACE], set[Lift.SET_OF]]), "", [Graphics.FONT_TINY, Graphics.FONT_XTINY], mFront);
        var y = 0.70;
        if (set[Lift.SET_LAST] != null) {
            line(dc, y, Lang.format(text(Rez.Strings.LastTime), [set[Lift.SET_LAST]]), "", [Graphics.FONT_XTINY], mDim);
            y = 0.79;
        }
        if (lift.index + 1 < lift.sets.size()) {
            var next = lift.sets[lift.index + 1] as Array;
            var format = text(Rez.Strings.NextSet);
            var at = format.find("$1$");
            var head = at == null ? "" : format.substring(0, at);
            var tail = at == null ? "" : format.substring(at + 3, format.length());
            var same = next[Lift.SET_EXERCISE] == set[Lift.SET_EXERCISE];
            line(dc, y, head + (same ? "" : next[Lift.SET_NAME] as String), later(next, same) + tail, [Graphics.FONT_XTINY], mFront);
        }
    }

    function drawRest(dc as Dc, field as LiftField, now as Number) as Void {
        var lift = field.mLift;
        var set = lift.current() as Array;
        var open = lift.restEnd == 0;
        if (open) {
            ring(dc, progress(lift), Graphics.COLOR_GREEN);
        } else {
            var span = lift.restEnd - lift.restStart;
            ring(dc, span <= 0 ? 1.0 : (now - lift.restStart).toFloat() / span, Graphics.COLOR_ORANGE);
        }
        status(dc, field, 0.21, false);
        var secs = open ? lift.restSoFar(now) : lift.restLeft(now);
        line(dc, 0.38, clock(secs), "", [Graphics.FONT_NUMBER_MEDIUM, Graphics.FONT_NUMBER_MILD], open ? Graphics.COLOR_ORANGE : mFront);
        line(dc, 0.54, set[Lift.SET_NAME] as String, side(set), [Graphics.FONT_SMALL, Graphics.FONT_TINY, Graphics.FONT_XTINY], mFront);
        line(dc, 0.64, set[Lift.SET_TARGET] as String, "", [Graphics.FONT_MEDIUM, Graphics.FONT_SMALL, Graphics.FONT_TINY], mFront);
        var y = 0.73;
        if (set[Lift.SET_LAST] != null) {
            line(dc, y, Lang.format(text(Rez.Strings.LastTime), [set[Lift.SET_LAST]]), "", [Graphics.FONT_XTINY], mDim);
            y = 0.81;
        }
        var step = dc.getFontHeight(Graphics.FONT_XTINY).toFloat() / mSize;
        for (var i = lift.index + 1; i < lift.sets.size() && i <= lift.index + 3; i++) {
            if (y + step / 2 > 0.92) { break; }
            var after = lift.sets[i] as Array;
            var same = after[Lift.SET_EXERCISE] == (lift.sets[i - 1] as Array)[Lift.SET_EXERCISE];
            line(dc, y, same ? "" : after[Lift.SET_NAME] as String, later(after, same), [Graphics.FONT_XTINY], mDim);
            y += step;
        }
    }

    function drawShared(dc as Dc, field as LiftField, now as Number) as Void {
        var lift = field.mLift;
        var w = dc.getWidth();
        var h = dc.getHeight();
        var mark = h / 3 > 24 ? 24 : h / 3;
        var room = w - mark * 2 - 8;
        phone(dc, w - mark / 2 - 4, h / 2, mark, field.phoneState(), field.mOutbox.size());
        var text1 = null;
        var text2 = null;
        var keep = "";
        var colour = mFront;
        if (!lift.hasPlan()) {
            text1 = text(Rez.Strings.Waiting);
        } else if (lift.finished()) {
            text1 = text(Rez.Strings.AllDone);
        } else if (lift.resting) {
            var open = lift.restEnd == 0;
            text1 = clock(open ? lift.restSoFar(now) : lift.restLeft(now));
            colour = open ? Graphics.COLOR_ORANGE : mFront;
            boxed(dc, w / 2, h / 2, text1, "", [Graphics.FONT_NUMBER_MEDIUM, Graphics.FONT_NUMBER_MILD, Graphics.FONT_MEDIUM], room, colour);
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
            boxed(dc, w / 2, h * 3 / 10, text1 as String, keep, [Graphics.FONT_SMALL, Graphics.FONT_TINY, Graphics.FONT_XTINY], room, colour);
            boxed(dc, w / 2, h * 7 / 10, text2 as String, "", [Graphics.FONT_MEDIUM, Graphics.FONT_SMALL, Graphics.FONT_TINY], room, colour);
        } else {
            boxed(dc, w / 2, h / 2, text1 as String, text2 == null ? keep : keep + " " + text2, [Graphics.FONT_SMALL, Graphics.FONT_TINY, Graphics.FONT_XTINY], room, colour);
        }
    }

    // Elapsed time and heart rate, or heart rate alone, centred in one row.
    function status(dc as Dc, field as LiftField, at as Float, withTime as Boolean) as Void {
        var font = Graphics.FONT_TINY;
        var y = (mSize * at).toNumber();
        var timeText = withTime ? clock(field.mElapsedMs / 1000) : "";
        var bpm = field.mHeartRate > 0 ? field.mHeartRate.toString() : "--";
        var heart = dc.getFontHeight(font) * 6 / 10;
        var gap = withTime ? heart : 0;
        var width = dc.getTextWidthInPixels(timeText, font) + gap + heart + 4 + dc.getTextWidthInPixels(bpm, font);
        var x = (mSize - width) / 2;
        dc.setColor(mFront, Graphics.COLOR_TRANSPARENT);
        if (withTime) {
            dc.drawText(x, y, font, timeText, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
            x += dc.getTextWidthInPixels(timeText, font) + gap;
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
        var c = mSize / 2;
        var half = dc.getFontHeight(fonts[0]) / 2;
        var far = (y - c).abs() + half;
        var room = far >= c ? 0 : (2 * Math.sqrt(c * c - far * far)).toNumber() - 2 * mPen - mSize / 25;
        boxed(dc, c, y, value, keep, fonts, room, colour);
    }

    // A long text shortens before it shrinks: each font is tried whole, then with `value` cut to
    // no less than ten characters, before the next smaller one. `keep` is never cut.
    function boxed(dc as Dc, x as Number, y as Number, value as String, keep as String, fonts as Array, room as Number, colour as Number) as Void {
        var font = fonts[fonts.size() - 1];
        var shown = null;
        for (var i = 0; i < fonts.size() && shown == null; i++) {
            if (dc.getTextWidthInPixels(value + keep, fonts[i]) <= room) {
                shown = value + keep;
                font = fonts[i];
            } else {
                var least = i == fonts.size() - 1 ? 1 : 10;
                for (var n = value.length() - 1; n >= least && shown == null; n--) {
                    var short = value.substring(0, n) + "…" + keep;
                    if (dc.getTextWidthInPixels(short, fonts[i]) <= room) {
                        shown = short;
                        font = fonts[i];
                    }
                }
            }
        }
        if (shown == null) { shown = keep; }
        dc.setColor(colour, Graphics.COLOR_TRANSPARENT);
        dc.drawText(x, y, font, shown, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    static function clock(secs as Number) as String {
        var h = secs / 3600;
        var m = secs / 60 % 60;
        var s = secs % 60;
        if (h > 0) { return h + ":" + m.format("%02d") + ":" + s.format("%02d"); }
        return m + ":" + s.format("%02d");
    }
}

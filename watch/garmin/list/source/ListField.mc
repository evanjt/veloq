import Toybox.Activity;
import Toybox.Application;
import Toybox.Communications;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;
import Toybox.Time;
import Toybox.WatchUi;

// The sets ahead as a list, on a second screen. It takes the plan and the place from the phone
// and moves on with LAP by itself, as the lift field does. It sends nothing back, so no press is
// counted twice and the lift field works without it.
class ListField extends WatchUi.DataField {
    var mLift as Lift = new Lift();
    var mStrings as Dictionary = {};

    function initialize() {
        DataField.initialize();
        var kept = Application.Storage.getValue("lift");
        if (kept instanceof Dictionary) { mLift.restore(kept); }
        Communications.registerForPhoneAppMessages(method(:onPhone));
    }

    function onPhone(message as Communications.PhoneAppMessage) as Void {
        var data = message.data;
        if (!(data instanceof Dictionary) || Lift.whole(data["v"]) != 1) { return; }
        var kind = data["k"];
        var changed = false;
        if ("plan".equals(kind)) {
            changed = mLift.takePlan(data);
        } else if ("place".equals(kind)) {
            changed = mLift.takePlace(data);
        }
        if (changed) {
            Application.Storage.setValue("lift", mLift.keep());
            WatchUi.requestUpdate();
        }
    }

    function onTimerLap() as Void {
        mLift.forward(Time.now().value(), 0);
        Application.Storage.setValue("lift", mLift.keep());
        WatchUi.requestUpdate();
    }

    function text(id as ResourceId) as String {
        var found = mStrings.get(id);
        if (found == null) {
            found = WatchUi.loadResource(id) as String;
            mStrings.put(id, found);
        }
        return found as String;
    }

    function onUpdate(dc as Dc) as Void {
        var back = getBackgroundColor();
        var front = back == Graphics.COLOR_BLACK ? Graphics.COLOR_WHITE : Graphics.COLOR_BLACK;
        var dim = back == Graphics.COLOR_BLACK ? Graphics.COLOR_LT_GRAY : Graphics.COLOR_DK_GRAY;
        dc.setColor(front, back);
        dc.clear();
        if (dc has :setAntiAlias) { dc.setAntiAlias(true); }
        var w = dc.getWidth();
        var h = dc.getHeight();
        var font = Graphics.FONT_XTINY;
        var step = dc.getFontHeight(font);
        if (!mLift.hasPlan()) {
            dc.drawText(w / 2, h / 2, font, text(Rez.Strings.Waiting),
                Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
            return;
        }
        var header = h >= step * 4;
        var top = header ? step + step / 2 : 0;
        var rows = (h - top) / step;
        if (rows < 1) { rows = 1; }
        if (header) {
            var count = mLift.finished() ? text(Rez.Strings.AllDone)
                : text(Rez.Strings.Sets) + " " + mLift.doneCount() + "/" + mLift.total();
            dc.drawText(w / 2, step * 3 / 4, font, count, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        }
        var from = Agenda.first(mLift, rows);
        for (var i = 0; i < rows && from + i < mLift.sets.size(); i++) {
            var row = from + i;
            var y = top + i * step + step / 2;
            var mark = Agenda.mark(mLift, row);
            var set = mLift.sets[row] as Array;
            var room = chord(w, h, y, step);
            var pad = step;
            if (mark == Agenda.ROW_NOW) {
                dc.setColor(Graphics.COLOR_GREEN, Graphics.COLOR_TRANSPARENT);
                dc.fillCircle(w / 2 - room / 2 + step / 3, y, step / 4);
            } else if (mark == Agenda.ROW_DONE) {
                dc.setColor(dim, Graphics.COLOR_TRANSPARENT);
                dc.drawCircle(w / 2 - room / 2 + step / 3, y, step / 4);
            }
            dc.setColor(mark == Agenda.ROW_DONE ? dim : front, Graphics.COLOR_TRANSPARENT);
            var label = (set[Lift.SET_NAME] as String) + " " + (set[Lift.SET_TARGET] as String);
            dc.drawText(w / 2 + pad / 2, y, font, fit(dc, label, font, room - pad),
                Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        }
    }

    // The width of a row at height `y`, narrowing toward the edge of a round face.
    function chord(w as Number, h as Number, y as Number, step as Number) as Number {
        var c = h / 2;
        var far = (y - c).abs() + step / 2;
        if (w != h) { return w - 8; }
        if (far >= c) { return 0; }
        return (2 * Math.sqrt(c * c - far * far)).toNumber() - 8;
    }

    function fit(dc as Dc, value as String, font as FontType, room as Number) as String {
        if (dc.getTextWidthInPixels(value, font) <= room) { return value; }
        for (var n = value.length() - 1; n > 1; n--) {
            var short = value.substring(0, n) + "…";
            if (dc.getTextWidthInPixels(short, font) <= room) { return short; }
        }
        return "…";
    }
}

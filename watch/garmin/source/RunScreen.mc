import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;
import Toybox.Time;
import Toybox.WatchUi;

// What the run screen says, as rows. It draws nothing: the face places the rows, and the follower,
// the store and the GPS decide the state. A state is a dictionary from `state`, with "k" one of
//   "on" a section on its line, "off" a section off its line, "finish" the finish held for ten
//   seconds, "ready" sections held and none being run, "gps" no position yet, "none" no sections.
//
// The rows are five slots in the same places for every state, so a change of state never moves
// a line: the head, then NAME, TIME, GAP and FOOT, each with the room its first font needs. A row
// is [text, keep, fonts, role, shrink]. Role 0 is the main colour and 1 the dim one. Nothing is coloured
// for ahead or behind: the figures say it.
class RunScreen {
    static const ROW_TEXT = 0;
    static const ROW_KEEP = 1;
    static const ROW_FONTS = 2;
    static const ROW_ROLE = 3;
    // 1 when the row shrinks to fit before it is cut, as a time and a sentence do.
    static const ROW_SHRINK = 4;

    // The slots under the head. Each is drawn in the first font or one that is no taller.
    static const SLOTS = 4;
    static const NAME = 0;
    static const TIME = 1;
    static const GAP = 2;
    static const FOOT = 3;
    static const BANDS = [
        [Graphics.FONT_SMALL, Graphics.FONT_TINY, Graphics.FONT_XTINY],
        [Graphics.FONT_NUMBER_MILD, Graphics.FONT_MEDIUM, Graphics.FONT_SMALL],
        [Graphics.FONT_MEDIUM, Graphics.FONT_SMALL, Graphics.FONT_TINY],
        [Graphics.FONT_XTINY]
    ];
    // A word in a slot that holds figures elsewhere: number fonts have no letters.
    static const WORDS = [Graphics.FONT_MEDIUM, Graphics.FONT_SMALL, Graphics.FONT_TINY];
    static const NOTES = [Graphics.FONT_TINY, Graphics.FONT_XTINY];
    // A sentence shrinks before it is cut, so it has one font to be cut in.
    static const HINTS = [Graphics.FONT_XTINY];
    static const FIGURES = [Graphics.FONT_SMALL, Graphics.FONT_TINY, Graphics.FONT_XTINY];
    // The head's centre as a share of the face.
    static const HEAD_AT = 0.19;

    var mStrings as Dictionary = {};

    function text(id as ResourceId) as String {
        var found = mStrings.get(id);
        if (found == null) {
            found = WatchUi.loadResource(id) as String;
            mStrings.put(id, found);
        }
        return found as String;
    }

    // The state for what the follower shows, `shown`, or for the lack of it. `fixed` is a recent
    // GPS position, `count` the sections held, `last` the name and `lastTime` the seconds of the
    // last finish this activity, `came` the epoch seconds the sections were last sent.
    static function state(shown as Dictionary or Null, count as Number, fixed as Boolean,
            last as String or Null, lastTime as Float, came as Number, now as Number,
            paused as Boolean) as Dictionary {
        var s = { "k" => "ready", "count" => count, "last" => last, "lastTime" => lastTime,
            "came" => came, "now" => now, "paused" => paused, "frac" => 0.0, "gap" => null };
        if (shown != null) {
            var d = shown as Dictionary;
            var finish = "finish".equals(d["k"]);
            s["k"] = d["k"];
            s["name"] = d["name"];
            s["time"] = d["time"];
            s["gap"] = finish ? d["best"] : d["gap"];
            s["frac"] = d["frac"];
        } else if (count == 0) {
            s["k"] = "none";
        } else if (!fixed) {
            s["k"] = "gps";
        }
        return s;
    }

    // The head and the four slots of a state.
    function rows(s as Dictionary) as Array {
        var kind = s["k"] as String;
        var out = [row(head(s), [Graphics.FONT_TINY], 0)];
        for (var i = 0; i < SLOTS; i++) { out.add(row("", BANDS[i] as Array, 0)); }
        if ("on".equals(kind) || "off".equals(kind) || "finish".equals(kind)) {
            out[1 + NAME] = nameRow(s["name"] as String);
            out[1 + TIME] = row(Face.clock(seconds(s["time"])), BANDS[TIME] as Array, 0);
            out[1 + GAP] = row(gapText(s), BANDS[GAP] as Array, 0);
        } else if ("ready".equals(kind)) {
            var last = s["last"];
            out[1 + NAME] = row(cameText(s["came"] as Number, s["now"] as Number), NOTES, 1);
            out[1 + TIME] = row(readyText(s["count"] as Number), WORDS, 0);
            if (last != null) {
                out[1 + GAP] = row(Lang.format(text(Rez.Strings.LastRun), [Face.clock(seconds(s["lastTime"]))]), FIGURES, 0);
                out[1 + FOOT] = row(last as String, BANDS[FOOT] as Array, 1);
            }
        } else if ("gps".equals(kind)) {
            out[1 + TIME] = row(text(Rez.Strings.WaitingGps), WORDS, 0);
        } else {
            out[1 + TIME] = row(text(Rez.Strings.NoSectionsYet), WORDS, 0);
            out[1 + GAP] = row(text(Rez.Strings.OpenVeloq), HINTS, 1);
        }
        return out;
    }

    // Two lines for a shared layout and the one that stands alone when there is room for one:
    // [first, second or null, alone].
    function shared(s as Dictionary) as Array {
        var kind = s["k"] as String;
        if ("on".equals(kind) || "off".equals(kind) || "finish".equals(kind)) {
            var gap = gapText(s);
            var time = Face.clock(seconds(s["time"]));
            var second = gap.length() > 0 ? gap : time;
            return [s["name"], second, second];
        }
        if ("ready".equals(kind)) {
            var ready = readyText(s["count"] as Number);
            var last = s["last"];
            if (last == null) { return [ready, null, ready]; }
            return [ready, Lang.format(text(Rez.Strings.LastRun), [Face.clock(seconds(s["lastTime"]))]), ready];
        }
        if ("gps".equals(kind)) {
            var wait = text(Rez.Strings.WaitingGps);
            return [wait, null, wait];
        }
        var none = text(Rez.Strings.NoSectionsYet);
        return [none, text(Rez.Strings.OpenVeloq), none];
    }

    function row(value as String, fonts as Array, role as Number) as Array {
        return [value, "", fonts, role, true];
    }

    // The name of a section is the one row that is cut to fit before it shrinks.
    function nameRow(value as String) as Array {
        return [value, "", BANDS[NAME], 0, false];
    }

    // The head: Paused while the timer is held, which the section clock runs through, or Done on
    // a finish.
    function head(s as Dictionary) as String {
        if (s["paused"] as Boolean) { return text(Rez.Strings.Paused); }
        return "finish".equals(s["k"]) ? text(Rez.Strings.Done) : "";
    }

    // The gap to the best: blank while off the line, First time with no best, else signed seconds.
    function gapText(s as Dictionary) as String {
        var kind = s["k"] as String;
        if ("off".equals(kind)) { return ""; }
        var gap = s["gap"];
        if (gap == null) { return "finish".equals(kind) ? "" : text(Rez.Strings.FirstTime); }
        return Lang.format(text(Rez.Strings.GapSeconds), [signed(Follow.real(gap))]);
    }

    function readyText(count as Number) as String {
        return Lang.format(text(count == 1 ? Rez.Strings.SectionsReadyOne : Rez.Strings.SectionsReadyMany), [count]);
    }

    // The day the sections came, as the day and month, or today.
    function cameText(came as Number, now as Number) as String {
        if (came <= 0) { return ""; }
        var at = Time.Gregorian.info(new Time.Moment(came), Time.FORMAT_SHORT);
        var today = Time.Gregorian.info(new Time.Moment(now), Time.FORMAT_SHORT);
        if (at.day == today.day && at.month == today.month && now - came < 86400) {
            return text(Rez.Strings.CameToday);
        }
        return Lang.format(text(Rez.Strings.CameOn), [at.day + "." + at.month]);
    }

    // Seconds with a sign, to a tenth under ten seconds and whole above.
    static function signed(secs as Float) as String {
        var size = secs < 0 ? -secs : secs;
        if (size < 0.05) { return "0.0"; }
        var sign = secs < 0 ? "-" : "+";
        return sign + (size < 9.95 ? size.format("%.1f") : (size + 0.5).toNumber().toString());
    }

    static function seconds(value) as Number {
        var secs = Follow.real(value);
        return secs < 0 ? 0 : secs.toNumber();
    }

    // The centre of each slot's band on a face of `size`, from the head's foot. The band is as
    // tall as the slot's first font, so a line in a smaller font never reaches its neighbour.
    static function centres(size as Number) as Array {
        var heights = [];
        for (var i = 0; i < SLOTS; i++) {
            heights.add(Graphics.getFontHeight((BANDS[i] as Array)[0]));
        }
        var head = (size * HEAD_AT).toNumber() + Graphics.getFontHeight(Graphics.FONT_TINY) / 2;
        return Face.stack(size, head, heights);
    }

    // What a row shows in `room`, as [text, font]: the first font it fits whole, and when none
    // does, the last cut to fit. A row that is cut before it shrinks is fitText's.
    static function fit(measure as Measure, row as Array, room as Number) as Array {
        var fonts = row[ROW_FONTS] as Array;
        var value = row[ROW_TEXT] as String;
        if (!(row[ROW_SHRINK] as Boolean)) { return Face.fitText(measure, value, "", fonts, room); }
        for (var i = 0; i < fonts.size(); i++) {
            if (measure.width(value, fonts[i]) <= room) { return [value, fonts[i]]; }
        }
        return Face.fitText(measure, value, "", [fonts[fonts.size() - 1]], room);
    }

    // The width a line centred at y, `half` high on each side, may fill inside the ring.
    static function room(size as Number, y as Number, half as Number, pen as Number) as Number {
        var c = size / 2;
        var far = (y - c).abs() + half;
        return far >= c ? 0 : (2 * Math.sqrt(c * c - far * far)).toNumber() - 2 * pen - size / 25;
    }
}

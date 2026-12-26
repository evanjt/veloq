import Toybox.Application;
import Toybox.Lang;
import Toybox.Time;

// The athlete's planned entries as the field keeps them: one storage key an entry, and an index of
// each one's handle, revision, day, sport family and followed mark. Nothing here touches the lift,
// its outbox or the sections.
//
// A batch from the phone, a dictionary:
//   "k" "days", "v" 1, "n" the sync's number, "i" the batch's place in it
//   "w" every entry the phone wants held, flat: handle, revision, handle, revision, ... Left out
//       when an entry filled the batch alone, which then drops nothing
//   "u" the settings, each 1 or 0, in every batch. A batch with none keeps what is held, and all
//       start off.
//   "e" the entries, each "h" its handle, "r" its revision, "f" its sport, "n" its name, "d" its
//       day as YYYY-MM-DD (left out for any day), "t" seconds, "m" metres and "s" steps or "w" words
// An entry is stored again only for another revision, and every handle the list leaves out is
// dropped. Each batch is answered with everything held, so a batch taken twice changes nothing.
class PlanStore {
    static const INDEX_KEY = "di";
    static const PREFIX = "d.";
    static const SETTINGS_KEY = "du";
    static const MOST_SETTINGS = 3;
    // An index entry: [handle, revision, day, family, followed]. The day is "" for any day.
    static const IX_HANDLE = 0;
    static const IX_REV = 1;
    static const IX_DAY = 2;
    static const IX_FAMILY = 3;
    static const IX_FOLLOWED = 4;

    var index as Array = [];
    // The settings as the phone sent them, each 1 or 0.
    var settings as Array = [0, 0];

    function initialize() {
        var set = Application.Storage.getValue(SETTINGS_KEY);
        if (set instanceof Array) { settings = set as Array; }
        var kept = Application.Storage.getValue(INDEX_KEY);
        if (kept instanceof Array) { index = kept as Array; }
    }

    function size() as Number { return index.size(); }

    // Where the handle sits in the index, or -1.
    function find(handle as String) as Number {
        for (var i = 0; i < index.size(); i++) {
            if (handle.equals((index[i] as Array)[IX_HANDLE])) { return i; }
        }
        return -1;
    }

    // The FIT sport an entry is for: a ride of any kind is cycling's, 2, and any other is 1.
    static function familyOf(sport as String) as Number {
        var lower = sport.toLower();
        return (lower.find("ride") != null || lower.find("cycl") != null || lower.find("bike") != null) ? 2 : 1;
    }

    // Reads the settings a batch carries: whole flags only, else what is held stays.
    function readSettings(wire as Array) as Boolean {
        if (wire.size() < 2 || wire.size() > MOST_SETTINGS) { return false; }
        var read = [];
        for (var i = 0; i < wire.size(); i++) {
            var flag = wire[i];
            if (!(flag instanceof Number) || ((flag as Number) != 0 && (flag as Number) != 1)) { return false; }
            read.add(flag);
        }
        settings = read;
        Application.Storage.setValue(SETTINGS_KEY, settings);
        return true;
    }

    // Takes one batch. True when what is held changed.
    function take(batch as Dictionary) as Boolean {
        var changed = false;
        var set = batch["u"];
        if (set instanceof Array) { readSettings(set as Array); }
        var entries = batch["e"];
        if (entries instanceof Array) {
            for (var i = 0; i < entries.size(); i++) {
                var entry = entries[i];
                if (entry instanceof Dictionary && keep(entry as Dictionary)) { changed = true; }
            }
        }
        var wanted = batch["w"];
        if (wanted instanceof Array && dropAllBut(wanted as Array)) { changed = true; }
        if (changed) { Application.Storage.setValue(INDEX_KEY, index); }
        return changed;
    }

    // Stores one entry unless the same revision is held. True when it was stored. A new revision
    // is a new entry, so a followed mark does not outlive it.
    function keep(entry as Dictionary) as Boolean {
        var handle = entry["h"];
        var revision = entry["r"];
        var sport = entry["f"];
        if (!(handle instanceof String) || !(revision instanceof Number) || !(sport instanceof String)) {
            return false;
        }
        var place = find(handle as String);
        if (place >= 0 && ((index[place] as Array)[IX_REV] as Number) == (revision as Number)) {
            return false;
        }
        Application.Storage.setValue(PREFIX + handle, entry);
        var day = entry["d"];
        var row = [handle, revision, day instanceof String ? day : "", familyOf(sport as String), 0];
        if (place >= 0) {
            index[place] = row;
        } else {
            index.add(row);
        }
        return true;
    }

    // Drops every entry held that the list does not name. True when one went.
    function dropAllBut(wanted as Array) as Boolean {
        var kept = [];
        for (var i = 0; i < index.size(); i++) {
            var row = index[i] as Array;
            if (wants(wanted, row[IX_HANDLE] as String)) {
                kept.add(row);
            } else {
                Application.Storage.deleteValue(PREFIX + row[IX_HANDLE]);
            }
        }
        var dropped = kept.size() != index.size();
        index = kept;
        return dropped;
    }

    static function wants(wanted as Array, handle as String) as Boolean {
        for (var i = 0; i + 1 < wanted.size(); i += 2) {
            if (handle.equals(wanted[i])) { return true; }
        }
        return false;
    }

    // The answer to a batch: every entry held, by handle and revision, and the settings held,
    // under the batch's sync.
    function held(batch as Dictionary) as Dictionary {
        var named = [];
        for (var i = 0; i < index.size(); i++) {
            var row = index[i] as Array;
            named.add({ "i" => row[IX_HANDLE], "r" => row[IX_REV] });
        }
        return { "k" => "daysHeld", "v" => 1, "n" => batch["n"], "s" => named, "u" => settings };
    }

    // Marks an entry as followed, as an activity that followed it ends. True when it is held.
    function markFollowed(handle as String) as Boolean {
        var place = find(handle);
        if (place < 0) { return false; }
        var row = index[place] as Array;
        row[IX_FOLLOWED] = 1;
        Application.Storage.setValue(INDEX_KEY, index);
        return true;
    }

    // The index rows an activity of `family` lists on `today` (YYYY-MM-DD): today's, then the
    // coming days in order, then any day, then the followed ones last. A day before today is not
    // listed.
    function listed(today as String, family as Number) as Array {
        var dated = [];
        var anyDay = [];
        var followed = [];
        for (var i = 0; i < index.size(); i++) {
            var row = index[i] as Array;
            var day = row[IX_DAY] as String;
            if (row[IX_FAMILY] != family) { continue; }
            if (day.length() > 0 && day.compareTo(today) < 0) { continue; }
            if (row[IX_FOLLOWED] == 1) {
                followed.add(row);
            } else if (day.length() == 0) {
                anyDay.add(row);
            } else {
                insertByDay(dated, row);
            }
        }
        dated.addAll(anyDay);
        dated.addAll(followed);
        return dated;
    }

    // Adds the row after every row of the same or an earlier day, so a day keeps its sent order.
    static function insertByDay(rows as Array, row as Array) as Void {
        var at = rows.size();
        while (at > 0 && ((rows[at - 1] as Array)[IX_DAY] as String).compareTo(row[IX_DAY] as String) > 0) {
            at--;
        }
        rows.add(null);
        for (var i = rows.size() - 1; i > at; i--) { rows[i] = rows[i - 1]; }
        rows[at] = row;
    }

    // The entry as it was stored, or null when it is not.
    function load(handle as String) as Dictionary or Null {
        var entry = Application.Storage.getValue(PREFIX + handle);
        return entry instanceof Dictionary ? entry as Dictionary : null;
    }

    // The watch's own date as YYYY-MM-DD, so tomorrow's entry is today's with no phone.
    static function todayText() as String {
        var at = Time.Gregorian.info(Time.now(), Time.FORMAT_SHORT);
        return at.year.format("%04d") + "-" + at.month.format("%02d") + "-" + at.day.format("%02d");
    }
}

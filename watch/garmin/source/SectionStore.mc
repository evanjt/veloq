import Toybox.Application;
import Toybox.Lang;
import Toybox.Time;

// The athlete's sections as the field keeps them: one storage key a section, and an index of each
// id held with its revision and its first point, so a later field can load the nearest without
// reading the rest. Nothing here touches the lift or its outbox.
//
// A batch from the phone, a dictionary:
//   "k" "sec", "v" 1, "n" the sync's number, "i" the batch's place in it
//   "w" every section the phone wants held, flat: id, revision, id, revision, ... Left out when a
//       section filled the batch alone, which then drops nothing
//   "o" the four watch settings, "show_sections", "buzz_finish", "buzz_rest" and "alert_start", 1
//       or 0, in a sync's first batch. A key left out keeps its value, and all four start on.
//   "s" the sections, each "id", its revision "r", "name", its first point "at" in millionths of
//       a degree, and "p", "h" and "d" as the follower reads them
// A section is stored again only for another revision, and every id the list leaves out is
// dropped. Each batch is answered with everything held, so a batch taken twice changes nothing.
class SectionStore {
    static const INDEX_KEY = "si";
    static const PREFIX = "s.";
    static const CAME_KEY = "sc";
    static const SETTINGS_KEY = "sw";
    // An index entry: [id, revision, latitude, longitude], degrees.
    static const IX_ID = 0;
    static const IX_REV = 1;

    var index as Array = [];
    // When the held sections last changed, in epoch seconds, or 0 when never.
    var came as Number = 0;
    // The watch settings the phone set. All start on, which is how the field behaved before them.
    var shows as Boolean = true;
    var buzzFinish as Boolean = true;
    var buzzRest as Boolean = true;
    var alertStart as Boolean = true;

    function initialize() {
        var set = Application.Storage.getValue(SETTINGS_KEY);
        if (set instanceof Dictionary) { readSettings(set as Dictionary); }
        var kept = Application.Storage.getValue(INDEX_KEY);
        if (kept instanceof Array) { index = kept as Array; }
        var at = Application.Storage.getValue(CAME_KEY);
        if (at instanceof Number) { came = at as Number; }
    }

    // Where the id sits in the index, or -1.
    function find(id as String) as Number {
        for (var i = 0; i < index.size(); i++) {
            if (id.equals((index[i] as Array)[IX_ID])) { return i; }
        }
        return -1;
    }

    // Reads whichever of the four settings the dictionary names.
    function readSettings(set as Dictionary) as Void {
        if (set["show_sections"] instanceof Number) { shows = (set["show_sections"] as Number) != 0; }
        if (set["buzz_finish"] instanceof Number) { buzzFinish = (set["buzz_finish"] as Number) != 0; }
        if (set["buzz_rest"] instanceof Number) { buzzRest = (set["buzz_rest"] as Number) != 0; }
        if (set["alert_start"] instanceof Number) { alertStart = (set["alert_start"] as Number) != 0; }
    }

    // The settings held, as the phone sends them.
    function settings() as Dictionary {
        return { "show_sections" => shows ? 1 : 0, "buzz_finish" => buzzFinish ? 1 : 0,
            "buzz_rest" => buzzRest ? 1 : 0, "alert_start" => alertStart ? 1 : 0 };
    }

    // Takes one batch. True when what is held changed.
    function take(batch as Dictionary) as Boolean {
        var changed = false;
        var set = batch["o"];
        if (set instanceof Dictionary) {
            readSettings(set as Dictionary);
            Application.Storage.setValue(SETTINGS_KEY, settings());
        }
        var sections = batch["s"];
        if (sections instanceof Array) {
            for (var i = 0; i < sections.size(); i++) {
                var section = sections[i];
                if (section instanceof Dictionary && keep(section as Dictionary)) { changed = true; }
            }
        }
        var wanted = batch["w"];
        if (wanted instanceof Array && dropAllBut(wanted as Array)) { changed = true; }
        if (changed) {
            Application.Storage.setValue(INDEX_KEY, index);
            came = Time.now().value();
            Application.Storage.setValue(CAME_KEY, came);
        }
        return changed;
    }

    // Stores one section unless the same revision is held. True when it was stored.
    function keep(section as Dictionary) as Boolean {
        var id = section["id"];
        var revision = section["r"];
        var at = section["at"];
        if (!(id instanceof String) || !(revision instanceof Number) || !(at instanceof Array) ||
                (at as Array).size() < 2) {
            return false;
        }
        var place = find(id as String);
        if (place >= 0 && ((index[place] as Array)[IX_REV] as Number) == (revision as Number)) {
            return false;
        }
        var lat = Follow.degrees((at as Array)[0]) / 1000000.0d;
        var lon = Follow.degrees((at as Array)[1]) / 1000000.0d;
        // The follower reads the first point in degrees, as "o".
        Application.Storage.setValue(PREFIX + id, { "id" => id, "name" => section["name"], "o" => [lat, lon],
            "p" => section["p"], "h" => section["h"], "d" => section["d"] });
        var entry = [id, revision, lat, lon];
        if (place >= 0) {
            index[place] = entry;
        } else {
            index.add(entry);
        }
        return true;
    }

    // Drops every section held that the list does not name. True when one went.
    function dropAllBut(wanted as Array) as Boolean {
        var kept = [];
        for (var i = 0; i < index.size(); i++) {
            var entry = index[i] as Array;
            if (wants(wanted, entry[IX_ID] as String)) {
                kept.add(entry);
            } else {
                Application.Storage.deleteValue(PREFIX + entry[IX_ID]);
            }
        }
        var dropped = kept.size() != index.size();
        index = kept;
        return dropped;
    }

    static function wants(wanted as Array, id as String) as Boolean {
        for (var i = 0; i + 1 < wanted.size(); i += 2) {
            if (id.equals(wanted[i])) { return true; }
        }
        return false;
    }

    // The answer to a batch: every section held, by id and revision, and the settings held, under the batch's sync.
    function held(batch as Dictionary) as Dictionary {
        var named = [];
        for (var i = 0; i < index.size(); i++) {
            var entry = index[i] as Array;
            named.add({ "i" => entry[IX_ID], "r" => entry[IX_REV] });
        }
        return { "k" => "held", "v" => 1, "n" => batch["n"], "s" => named, "c" => settings() };
    }

    function size() as Number { return index.size(); }

    // The FIT sport a held section is for: a ride's id starts "ride:", any other is a run's.
    static function familyOf(id as String) as Number {
        return id.find("ride:") == 0 ? 2 : 1;
    }

    // The section at the index's place, as the follower takes it, or null when it is not stored or
    // is for another sport than `sport`.
    function loadFor(at as Number, sport as Number) as Dictionary or Null {
        if (familyOf((index[at] as Array)[IX_ID] as String) != sport) { return null; }
        return load(at);
    }

    // The section at the index's place, as the follower takes it, or null when it is not stored.
    function load(at as Number) as Dictionary or Null {
        var id = (index[at] as Array)[IX_ID];
        var section = Application.Storage.getValue(PREFIX + id);
        if (!(section instanceof Dictionary)) { return null; }
        // The index already holds the id, so the follower shares it and does not keep a second.
        (section as Dictionary)["id"] = id;
        return section as Dictionary;
    }
}

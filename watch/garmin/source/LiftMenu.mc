import Toybox.Lang;
import Toybox.WatchUi;

// The corrections, from the activity menu with the buttons: the reps of the set done last, one
// step back or on, and the whole workout with the set in hand marked.
module LiftMenu {
    const MOST_REPS = 40;
    // How far past a set's own count the reps list reaches.
    const REPS_PAST = 20;
    // The step of the seconds list of a hold, and the least it reaches.
    const HOLD_STEP = 5;
    const LONGEST_HOLD = 60;

    function main(field as LiftField) as Menu2 {
        var lift = field.mLift;
        var last = lift.lastSet();
        var menu = new WatchUi.Menu2({ :title => WatchUi.loadResource(Rez.Strings.AppName) as String });
        if (last != null) {
            menu.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.EditReps) as String,
                repsLabel(field.mFace, lift, last as Array), :reps, null));
        }
        if (last != null && Lift.choicesOf(last as Array) != null) {
            menu.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.EditWeight) as String,
                weightLabel(field.mFace, lift, last as Array), :weight, null));
        }
        if (last != null) {
            menu.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.Undo) as String, null, :undo, null));
        }
        if (!lift.finished()) {
            menu.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.Skip) as String, null, :skip, null));
        }
        menu.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.AllSets) as String, null, :sets, null));
        menu.addItem(statusItem());
        menu.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.Version) as String,
            FieldVersion.VALUE, :version, null));
        return menu;
    }

    // The entry every menu carries, in every state and role.
    function statusItem() as MenuItem {
        return new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.StatusTitle) as String, null, :status, null);
    }

    // The rows of the status page, each [label, detail]: whether the phone is in reach, when Veloq
    // was last heard, what the watch holds, the presses waiting to be sent and the version.
    // `heardSecs` is null when Veloq has not been heard since the screen opened.
    function statusRows(face as Face, linked as Boolean, heardSecs as Number or Null, lift as Lift,
            waiting as Number, now as Number) as Array {
        var held = face.text(Rez.Strings.Waiting);
        if (lift.empty()) {
            held = face.text(Rez.Strings.StartEmpty);
        } else if (lift.id != null) {
            held = Lang.format(face.text(lift.sets.size() == 1 ? Rez.Strings.SetsOne : Rez.Strings.SetsMany),
                [lift.sets.size()]);
        }
        var since = face.startedText(lift.began, now);
        if (lift.id != null && since.length() > 0) { held = held + ", " + since; }
        return [
            [face.text(Rez.Strings.StatusPhone), face.text(linked ? Rez.Strings.InReach : Rez.Strings.NotInReach)],
            [face.text(Rez.Strings.StatusVeloq), heardSecs == null ? face.text(Rez.Strings.NotHeard) : agoText(face, heardSecs)],
            [face.text(Rez.Strings.StatusHolds), held],
            [face.text(Rez.Strings.StatusToSend), waiting.toString()],
            [face.text(Rez.Strings.Version), FieldVersion.VALUE]
        ];
    }

    // How long ago, in the largest of seconds, minutes and hours that is at least one.
    function agoText(face as Face, secs as Number) as String {
        if (secs < 60) { return Lang.format(face.text(Rez.Strings.AgoSeconds), [secs < 0 ? 0 : secs]); }
        if (secs < 3600) { return Lang.format(face.text(Rez.Strings.AgoMinutes), [secs / 60]); }
        return Lang.format(face.text(Rez.Strings.AgoHours), [secs / 3600]);
    }

    function status(field as LiftField) as Menu2 {
        var menu = new WatchUi.Menu2({ :title => WatchUi.loadResource(Rez.Strings.StatusTitle) as String });
        var rows = statusRows(field.mFace, field.reachable(), field.heardSecs(), field.mLift,
            field.mOutbox.size(), LiftField.now());
        for (var i = 0; i < rows.size(); i++) {
            var row = rows[i] as Array;
            menu.addItem(new WatchUi.MenuItem(row[0] as String, row[1] as String, :row, null));
        }
        if (field.mLift.empty()) {
            menu.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.ClearEmpty) as String, null, :clear, null));
        }
        return menu;
    }

    // What the phone offers to start, while no lift is live.
    function starts(field as LiftField) as Menu2 {
        var menu = new WatchUi.Menu2({ :title => WatchUi.loadResource(Rez.Strings.StartTitle) as String });
        var entries = field.mStarts.entries;
        for (var i = 0; i < entries.size(); i++) {
            var entry = entries[i] as Array;
            menu.addItem(new WatchUi.MenuItem(Starts.nameOf(entry), Starts.detailOf(entry), i, null));
        }
        menu.addItem(statusItem());
        menu.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.Version) as String,
            FieldVersion.VALUE, :version, null));
        return menu;
    }

    // The reps item's sub label, built from the set the menu holds: its reps, else its target.
    function repsLabel(face as Face, lift as Lift, set as Array) as String {
        var reps = lift.repsOf(set);
        return face.name(set) + ", " + (reps >= 0 ? reps.toString() : set[Lift.SET_TARGET] as String);
    }

    // The weight item's sub label, built from the set the menu holds: its weight, else its target.
    function weightLabel(face as Face, lift as Lift, set as Array) as String {
        var weight = lift.weightOf(set);
        var target = set[Lift.SET_TARGET] as String;
        return face.name(set) + ", " +
            (weight != null ? Lift.weightText(weight) + " " + Lift.unitOf(target) : target);
    }

    // One entry for each weight the set offers, the one in hand in focus.
    function weights(lift as Lift, set as Array) as Menu2 {
        var menu = new WatchUi.Menu2({ :title => WatchUi.loadResource(Rez.Strings.EditWeight) as String });
        var choices = Lift.choicesOf(set) as Array;
        var unit = Lift.unitOf(set[Lift.SET_TARGET] as String);
        var held = lift.weightOf(set);
        var at = choices.size() / 2;
        for (var i = 0; i < choices.size(); i++) {
            menu.addItem(new WatchUi.MenuItem(Lift.weightText(choices[i]) + " " + unit, null, i, null));
            if (held != null && choices[i] == held) { at = i; }
        }
        menu.setFocus(at);
        return menu;
    }

    // The counts the reps list offers for a set, least first, none below one since the engine
    // records none. A hold is listed in seconds, in steps around its target; reps run past the
    // set's own count.
    function repsChoices(set as Array) as Array {
        var count = Lift.countOf(set);
        var list = [];
        if (Lift.timedOf(set)) {
            var top = count * 2 > LONGEST_HOLD ? count * 2 : LONGEST_HOLD;
            var placed = count < 1;
            for (var n = HOLD_STEP; n <= top; n += HOLD_STEP) {
                if (!placed && count < n) {
                    list.add(count);
                    placed = true;
                }
                if (count == n) { placed = true; }
                list.add(n);
            }
            return list;
        }
        var most = count + REPS_PAST > MOST_REPS ? count + REPS_PAST : MOST_REPS;
        for (var n = 1; n <= most; n++) { list.add(n); }
        return list;
    }

    // Where in the choices the list opens: the count corrected on the watch, else the set's own,
    // else the first. A count between two choices takes the next one up.
    function repsFocus(lift as Lift, set as Array, choices as Array) as Number {
        var want = lift.repsOf(set);
        if (want < 0) { want = Lift.countOf(set); }
        for (var i = 0; i < choices.size(); i++) {
            if ((choices[i] as Number) >= want) { return i; }
        }
        return choices.size() - 1;
    }

    function reps(lift as Lift, set as Array) as Menu2 {
        var menu = new WatchUi.Menu2({ :title => WatchUi.loadResource(Rez.Strings.EditReps) as String });
        var choices = repsChoices(set);
        var unit = Lift.timedOf(set) ? " s" : "";
        for (var i = 0; i < choices.size(); i++) {
            var n = choices[i] as Number;
            menu.addItem(new WatchUi.MenuItem(n.toString() + unit, null, n, null));
        }
        menu.setFocus(repsFocus(lift, set, choices));
        return menu;
    }

    function sets(field as LiftField) as Menu2 {
        var lift = field.mLift;
        var menu = new WatchUi.Menu2({ :title => WatchUi.loadResource(Rez.Strings.AllSets) as String });
        var doneWord = WatchUi.loadResource(Rez.Strings.Done) as String;
        var nowWord = WatchUi.loadResource(Rez.Strings.Now) as String;
        for (var i = 0; i < lift.sets.size(); i++) {
            var set = lift.sets[i] as Array;
            var reps = lift.repsDone(i);
            var detail = reps >= 0 ? reps.toString() : set[Lift.SET_TARGET] as String;
            if (i < lift.index) {
                detail = doneWord + ": " + detail;
            } else if (i == lift.index) {
                detail = nowWord + ": " + detail;
            }
            menu.addItem(new WatchUi.MenuItem(field.mFace.name(set), detail, i, null));
        }
        if (!lift.finished()) { menu.setFocus(lift.index); }
        return menu;
    }
}

class MainMenu extends WatchUi.Menu2InputDelegate {
    var mField as LiftField;

    function initialize(field as LiftField) {
        Menu2InputDelegate.initialize();
        mField = field;
    }

    function onSelect(item as MenuItem) as Void {
        var id = item.getId();
        // A correction opens on the set done last, which a plan or a place can have moved since
        // the menu was drawn: with none to name, nothing opens.
        var last = mField.mLift.lastSet();
        if (id == :reps) {
            if (last == null) { return; }
            WatchUi.pushView(LiftMenu.reps(mField.mLift, last as Array), new RepsMenu(mField, item, last as Array),
                WatchUi.SLIDE_LEFT);
        } else if (id == :weight) {
            if (last == null || Lift.choicesOf(last as Array) == null) { return; }
            WatchUi.pushView(LiftMenu.weights(mField.mLift, last as Array), new WeightMenu(mField, item, last as Array),
                WatchUi.SLIDE_LEFT);
        } else if (id == :sets) {
            WatchUi.pushView(LiftMenu.sets(mField), new WatchUi.Menu2InputDelegate(), WatchUi.SLIDE_LEFT);
        } else if (id == :status) {
            WatchUi.pushView(LiftMenu.status(mField), new StatusMenu(mField), WatchUi.SLIDE_LEFT);
        } else if (id == :version) {
            return;
        } else {
            mField.correct(id == :skip);
            WatchUi.popView(WatchUi.SLIDE_RIGHT);
        }
    }
}

class StartMenu extends WatchUi.Menu2InputDelegate {
    var mField as LiftField;

    function initialize(field as LiftField) {
        Menu2InputDelegate.initialize();
        mField = field;
    }

    function onSelect(item as MenuItem) as Void {
        var id = item.getId();
        if (id == :status) {
            WatchUi.pushView(LiftMenu.status(mField), new StatusMenu(mField), WatchUi.SLIDE_LEFT);
        } else if (id instanceof Number) {
            mField.begin(id);
            WatchUi.popView(WatchUi.SLIDE_RIGHT);
        }
    }
}

// The menu shown with no lift, in a role that has none, or before the field is up.
class NoLiftMenu extends WatchUi.Menu2InputDelegate {
    var mField as LiftField;

    function initialize(field as LiftField) {
        Menu2InputDelegate.initialize();
        mField = field;
    }

    function onSelect(item as MenuItem) as Void {
        if (item.getId() == :status) {
            WatchUi.pushView(LiftMenu.status(mField), new StatusMenu(mField), WatchUi.SLIDE_LEFT);
        }
    }
}

// The status page: its rows only read, and the one entry that lets go of an empty lift.
class StatusMenu extends WatchUi.Menu2InputDelegate {
    var mField as LiftField;

    function initialize(field as LiftField) {
        Menu2InputDelegate.initialize();
        mField = field;
    }

    function onSelect(item as MenuItem) as Void {
        if (item.getId() == :clear) {
            mField.clearEmpty();
            WatchUi.popView(WatchUi.SLIDE_RIGHT);
        }
    }
}

// The set is the one the menu opened on. A choice that no longer counts sends nothing and closes.
class RepsMenu extends WatchUi.Menu2InputDelegate {
    var mField as LiftField;
    var mRepsItem as MenuItem;
    var mSet as Array;

    function initialize(field as LiftField, repsItem as MenuItem, set as Array) {
        Menu2InputDelegate.initialize();
        mField = field;
        mRepsItem = repsItem;
        mSet = set;
    }

    function onSelect(item as MenuItem) as Void {
        if (mField.setReps(item.getId() as Number, mSet)) {
            mRepsItem.setSubLabel(LiftMenu.repsLabel(mField.mFace, mField.mLift, mSet));
        }
        WatchUi.popView(WatchUi.SLIDE_RIGHT);
    }
}

class WeightMenu extends WatchUi.Menu2InputDelegate {
    var mField as LiftField;
    var mWeightItem as MenuItem;
    var mSet as Array;

    function initialize(field as LiftField, weightItem as MenuItem, set as Array) {
        Menu2InputDelegate.initialize();
        mField = field;
        mWeightItem = weightItem;
        mSet = set;
    }

    function onSelect(item as MenuItem) as Void {
        // The choices are the set's own, as they were when the menu opened.
        var choices = Lift.choicesOf(mSet) as Array;
        if (mField.setWeight(choices[item.getId() as Number], mSet)) {
            mWeightItem.setSubLabel(LiftMenu.weightLabel(mField.mFace, mField.mLift, mSet));
        }
        WatchUi.popView(WatchUi.SLIDE_RIGHT);
    }
}

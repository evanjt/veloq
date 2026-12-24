import Toybox.Lang;
import Toybox.WatchUi;

// The corrections, from the activity menu with the buttons: the reps of the set done last, one
// step back or on, and the whole workout with the set in hand marked.
module LiftMenu {
    const MOST_REPS = 40;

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
        menu.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.Version) as String,
            FieldVersion.VALUE, :version, null));
        return menu;
    }

    // What the phone offers to start, while no lift is live.
    function starts(field as LiftField) as Menu2 {
        var menu = new WatchUi.Menu2({ :title => WatchUi.loadResource(Rez.Strings.StartTitle) as String });
        var entries = field.mStarts.entries;
        for (var i = 0; i < entries.size(); i++) {
            var entry = entries[i] as Array;
            menu.addItem(new WatchUi.MenuItem(entry[Starts.START_NAME] as String,
                entry[Starts.START_DETAIL] as String, i, null));
        }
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

    function reps(lift as Lift, set as Array) as Menu2 {
        var menu = new WatchUi.Menu2({ :title => WatchUi.loadResource(Rez.Strings.EditReps) as String });
        for (var n = 0; n <= MOST_REPS; n++) { menu.addItem(new WatchUi.MenuItem(n.toString(), null, n, null)); }
        var at = lift.repsOf(set);
        if (at < 0) { at = leadingNumber(set[Lift.SET_TARGET] as String); }
        menu.setFocus(at > MOST_REPS ? MOST_REPS : at);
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

    // The reps a target begins with, such as 8 for "8 × 31 kg", else 0.
    function leadingNumber(target as String) as Number {
        var n = 0;
        var chars = target.toCharArray();
        for (var i = 0; i < chars.size(); i++) {
            var digit = chars[i].toNumber() - '0'.toNumber();
            if (digit < 0 || digit > 9) { break; }
            n = n * 10 + digit;
        }
        return n;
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
        if (id instanceof Number) {
            mField.begin(id);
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

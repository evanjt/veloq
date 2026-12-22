import Toybox.Lang;
import Toybox.WatchUi;

// The corrections, from the activity menu with the buttons: the reps of the set done last, one
// step back or on, and the whole workout with the set in hand marked.
module LiftMenu {
    const MOST_REPS = 40;

    function main(field as LiftField) as Menu2 {
        var lift = field.mLift;
        var menu = new WatchUi.Menu2({ :title => WatchUi.loadResource(Rez.Strings.AppName) as String });
        if (lift.index > 0) {
            var last = lift.sets[lift.index - 1] as Array;
            var reps = lift.repsDone(lift.index - 1);
            menu.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.EditReps) as String,
                field.mFace.name(last) + ", " + (reps >= 0 ? reps.toString() : last[Lift.SET_TARGET] as String), :reps, null));
        }
        if (lift.index > 0) {
            menu.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.Undo) as String, null, :undo, null));
        }
        if (!lift.finished()) {
            menu.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.Skip) as String, null, :skip, null));
        }
        menu.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.AllSets) as String, null, :sets, null));
        return menu;
    }

    function reps(lift as Lift) as Menu2 {
        var menu = new WatchUi.Menu2({ :title => WatchUi.loadResource(Rez.Strings.EditReps) as String });
        for (var n = 0; n <= MOST_REPS; n++) { menu.addItem(new WatchUi.MenuItem(n.toString(), null, n, null)); }
        var at = lift.repsDone(lift.index - 1);
        if (at < 0) { at = leadingNumber((lift.sets[lift.index - 1] as Array)[Lift.SET_TARGET] as String); }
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
        if (id == :reps) {
            WatchUi.pushView(LiftMenu.reps(mField.mLift), new RepsMenu(mField), WatchUi.SLIDE_LEFT);
        } else if (id == :sets) {
            WatchUi.pushView(LiftMenu.sets(mField), new WatchUi.Menu2InputDelegate(), WatchUi.SLIDE_LEFT);
        } else {
            mField.correct(id == :skip);
            WatchUi.popView(WatchUi.SLIDE_RIGHT);
        }
    }
}

class RepsMenu extends WatchUi.Menu2InputDelegate {
    var mField as LiftField;

    function initialize(field as LiftField) {
        Menu2InputDelegate.initialize();
        mField = field;
    }

    function onSelect(item as MenuItem) as Void {
        mField.setReps(item.getId() as Number);
        WatchUi.popView(WatchUi.SLIDE_RIGHT);
    }
}

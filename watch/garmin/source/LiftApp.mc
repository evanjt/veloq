import Toybox.Application;
import Toybox.Lang;
import Toybox.System;
import Toybox.WatchUi;

class LiftApp extends Application.AppBase {
    var mField as LiftField or Null = null;

    function initialize() { AppBase.initialize(); }

    function getInitialView() {
        var field = makeField();
        mField = field;
        return [field, new Taps(field)];
    }

    // Opened from the activity menu, with full button input. Outside a lift the watch started
    // this on its own, so there is nothing to correct.
    function getSettingsView() {
        var field = mField;
        if (field == null || !field.mLift.hasPlan()) {
            var empty = new WatchUi.Menu2({ :title => WatchUi.loadResource(Rez.Strings.AppName) });
            empty.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.NoLift) as String,
                WatchUi.loadResource(Rez.Strings.WaitingHint) as String, :none, null));
            return [empty, new WatchUi.Menu2InputDelegate()];
        }
        return [LiftMenu.main(field), new MainMenu(field)];
    }
}

// Where touch is on in the activity, a tap on the left edge undoes a step and one on the right
// edge repeats it. Nothing needs a tap: LAP and the activity menu do it all.
class Taps extends WatchUi.InputDelegate {
    var mField as LiftField;

    function initialize(field as LiftField) {
        InputDelegate.initialize();
        mField = field;
    }

    function onTap(event as ClickEvent) as Boolean {
        var x = event.getCoordinates()[0];
        var width = System.getDeviceSettings().screenWidth;
        if (x < width / 4) {
            mField.correct(false);
            return true;
        }
        if (x > width * 3 / 4) {
            mField.correct(true);
            return true;
        }
        return false;
    }
}

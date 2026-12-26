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
        return [field];
    }

    // Opened from the activity menu, with full button input. Outside a lift the watch started
    // this on its own, so there is nothing to correct.
    function getSettingsView() {
        var field = mField;
        if (field != null && field.inLift() && !field.mLift.live() && field.mStarts.entries.size() > 0) {
            return [LiftMenu.starts(field), new StartMenu(field)];
        }
        if (field == null || !field.inLift() || !field.mLift.live()) {
            var empty = new WatchUi.Menu2({ :title => WatchUi.loadResource(Rez.Strings.AppName) });
            empty.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.NoLift) as String,
                WatchUi.loadResource(Rez.Strings.WaitingHint) as String, :none, null));
            if (field == null) {
                empty.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.Version) as String,
                    FieldVersion.VALUE, :version, null));
                return [empty, new WatchUi.Menu2InputDelegate()];
            }
            if (!field.inLift()) {
                if (field.mWorkout != null) { LiftMenu.addFollowing(empty); }
                empty.addItem(LiftMenu.planItem());
            }
            empty.addItem(LiftMenu.statusItem());
            empty.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.Version) as String,
                FieldVersion.VALUE, :version, null));
            return [empty, new NoLiftMenu(field as LiftField)];
        }
        return [LiftMenu.main(field), new MainMenu(field)];
    }
}

import Toybox.Application;
import Toybox.Lang;

class ListApp extends Application.AppBase {
    function initialize() { AppBase.initialize(); }

    function getInitialView() { return [new ListField()]; }
}

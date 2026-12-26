import Toybox.Application;
import Toybox.Lang;
import Toybox.Test;

(:test)
function aBatchTakenTwiceStoresEachSectionOnceDropsWhatIsNotWantedAndLeavesTheLift(logger as Logger) as Boolean {
    clearSectionStore();
    Application.Storage.setValue("lift", { "id" => "lift-1" });
    Application.Storage.setValue("out", [[7]]);

    var store = new SectionStore();
    var batch = { "k" => "sec", "v" => 1, "n" => 5, "i" => 0, "w" => ["lake", 11, "hill", 22],
        "s" => [batchSection("lake", 11), batchSection("hill", 22)] };
    Test.assert(store.take(batch));
    // The day they came is kept with them, and a batch that changes nothing leaves it.
    var came = store.came;
    Test.assert(came > 0);
    Test.assert(!store.take(batch));
    Test.assertEqual(store.came, came);
    Test.assertEqual(new SectionStore().came, came);
    Test.assertEqual(store.size(), 2);

    // A field opened again reads the same, and the follower follows what it reads.
    var reopened = new SectionStore();
    Test.assertEqual(reopened.size(), 2);
    var lake = reopened.load(reopened.find("lake")) as Dictionary;
    var origin = lake["o"] as Array;
    Test.assert((origin[0] as Double) > 46.49d && (origin[0] as Double) < 46.51d);
    var follow = new Follow([lake]);
    Test.assertEqual(follow.lines.size(), 1);

    // A new revision replaces its section, and an id the list leaves out goes.
    Test.assert(reopened.take({ "k" => "sec", "v" => 1, "n" => 6, "i" => 0, "w" => ["lake", 12],
        "s" => [batchSection("lake", 12)] }));
    Test.assertEqual(reopened.size(), 1);
    Test.assert(Application.Storage.getValue(SectionStore.PREFIX + "hill") == null);
    var answer = reopened.held({ "n" => 6 });
    Test.assertEqual(answer["k"], "held");
    Test.assertEqual(answer["n"], 6);
    var named = answer["s"] as Array;
    Test.assertEqual(named.size(), 1);
    Test.assertEqual((named[0] as Dictionary)["i"], "lake");
    Test.assertEqual((named[0] as Dictionary)["r"], 12);

    // A batch with no list keeps what it does not carry.
    Test.assert(reopened.take({ "k" => "sec", "v" => 1, "n" => 7, "i" => 0, "s" => [batchSection("bridge", 3)] }));
    Test.assertEqual(reopened.size(), 2);

    Test.assertEqual((Application.Storage.getValue("lift") as Dictionary)["id"], "lift-1");
    Test.assertEqual(((Application.Storage.getValue("out") as Array)[0] as Array)[0], 7);

    clearSectionStore();
    Application.Storage.deleteValue("lift");
    Application.Storage.deleteValue("out");
    return true;
}

(:test)
function theSettingsInABatchAreKeptAndAnsweredInTheHeldMessage(logger as Logger) as Boolean {
    clearSectionStore();
    var store = new SectionStore();
    // A watch never told holds the behaviour it had before the settings existed.
    var first = store.held({ "n" => 1 })["c"] as Dictionary;
    Test.assertEqual(first["show_sections"], 1);
    Test.assertEqual(first["buzz_finish"], 1);
    Test.assertEqual(first["buzz_rest"], 1);

    store.take({ "k" => "sec", "v" => 1, "n" => 2, "i" => 0,
        "o" => { "show_sections" => 1, "buzz_finish" => 0, "buzz_rest" => 0 }, "s" => [] });
    Test.assert(store.shows);
    Test.assert(!store.buzzFinish);
    Test.assert(!store.buzzRest);
    var answer = store.held({ "n" => 2 })["c"] as Dictionary;
    Test.assertEqual(answer["show_sections"], 1);
    Test.assertEqual(answer["buzz_finish"], 0);
    Test.assertEqual(answer["buzz_rest"], 0);

    // Later batches carry no "o" and leave them, and a field opened again reads them back.
    store.take({ "k" => "sec", "v" => 1, "n" => 2, "i" => 1, "s" => [batchSection("lake", 1)] });
    Test.assert(!new SectionStore().buzzFinish);

    store.take({ "k" => "sec", "v" => 1, "n" => 3, "i" => 0, "o" => { "buzz_finish" => 1 }, "s" => [] });
    var again = new SectionStore().held({ "n" => 3 })["c"] as Dictionary;
    Test.assertEqual(again["buzz_finish"], 1);
    Test.assertEqual(again["buzz_rest"], 0);

    clearSectionStore();
    Application.Storage.deleteValue(SectionStore.SETTINGS_KEY);
    return true;
}

(:test)
function aFieldLoadsOnlyTheSectionsOfTheActivitysSport(logger as Logger) as Boolean {
    Application.Storage.clearValues();
    var store = new SectionStore();
    var line = { "at" => [46500000, 6500000], "p" => [0, 0, 500, 0], "h" => [1, 0, 1, 0], "d" => [] };
    var run = { "id" => "canal", "r" => 1, "name" => "Canal" };
    var ride = { "id" => "ride:canal", "r" => 1, "name" => "Canal" };
    var keys = line.keys();
    for (var i = 0; i < keys.size(); i++) {
        run[keys[i]] = line[keys[i]];
        ride[keys[i]] = line[keys[i]];
    }
    store.keep(run);
    store.keep(ride);
    var ridden = store.loadFor(store.find("ride:canal"), 2);
    Test.assertEqual((ridden as Dictionary)["id"], "ride:canal");
    Test.assert(store.loadFor(store.find("canal"), 2) == null);
    Test.assert(store.loadFor(store.find("ride:canal"), 1) == null);
    Test.assert(store.loadFor(store.find("canal"), 1) != null);
    Application.Storage.clearValues();
    return true;
}

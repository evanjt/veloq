import Toybox.Application;
import Toybox.Lang;

// A straight section 200 m east from its first point, at a revision, as a batch carries it.
function batchSection(id as String, revision as Number) as Dictionary {
    return { "id" => id, "r" => revision, "name" => "Lake path", "at" => [46500000, 6500000],
        "p" => [0, 0, 100, 0, 200, 0], "h" => [1.0, 0.0, 1.0, 0.0], "d" => [[0, 60.0, 64.5, 0.0, 30.0, 60.0]] };
}

function clearSectionStore() as Void {
    var store = new SectionStore();
    store.dropAllBut([]);
    Application.Storage.deleteValue(SectionStore.INDEX_KEY);
    Application.Storage.deleteValue(SectionStore.CAME_KEY);
}

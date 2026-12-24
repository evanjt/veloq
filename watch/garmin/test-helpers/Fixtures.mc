import Toybox.Lang;
import Toybox.Test;
import Toybox.WatchUi;

// A message the engine sends, read from the shared wire files. Only the test build has them.
function wire(id as ResourceId) as Dictionary {
    return WatchUi.loadResource(id) as Dictionary;
}

// A set row as the engine sends it: twelve values, an empty string for a missing side or last time
// and a list for the weights, never null. The row's shape is taken from the engine's own plan. Its
// count and whether that is seconds are read from the target, as the engine writes them.
function wireRow(exercise as Number, set as Number, name as String, side as String, target as String,
        rest as Number, place as Number, of as Number, last as String, weights as Array) as Array {
    var timed = target.length() > 2 && target.substring(target.length() - 2, null).equals(" s");
    var counted = timed || target.find("×") != null || target.length() > 0 && leadingNumber(target).toString().length() == target.length();
    return wireRowCounted(exercise, set, name, side, target, rest, place, of, last, weights,
        counted ? leadingNumber(target) : 0, timed);
}

function wireRowCounted(exercise as Number, set as Number, name as String, side as String,
        target as String, rest as Number, place as Number, of as Number, last as String,
        weights as Array, count as Number, timed as Boolean) as Array {
    var shape = (wire(Rez.JsonData.WirePlanPart0)["sets"] as Array)[0] as Array;
    var row = [exercise, set, name, side, target, rest, place, of, last, weights, count, timed ? 1 : 0];
    Test.assertEqual(row.size(), shape.size());
    for (var i = 0; i < row.size(); i++) {
        Test.assert(row[i] != null);
        Test.assertEqual(row[i] instanceof Array, shape[i] instanceof Array);
        Test.assertEqual(row[i] instanceof String, shape[i] instanceof String);
    }
    return row;
}

// The number a text begins with, else 0.
function leadingNumber(text as String) as Number {
    var n = 0;
    var chars = text.toCharArray();
    for (var i = 0; i < chars.size(); i++) {
        var digit = chars[i].toNumber() - '0'.toNumber();
        if (digit < 0 || digit > 9) { break; }
        n = n * 10 + digit;
    }
    return n;
}

// A plan message as the engine sends it, its fields taken from the shared wire file.
function planMessage(id as String, rev as Number, part as Number, parts as Number, q as Number,
        p as Number, sets as Array) as Dictionary {
    var message = wire(Rez.JsonData.WirePlanPart0);
    message["id"] = id;
    message["rev"] = rev;
    message["q"] = q;
    message["p"] = p;
    message["part"] = part;
    message["parts"] = parts;
    message["sets"] = sets;
    return message;
}

function rowThenBench() as Array {
    return [
        wireRow(0, 0, "Row", "left", "8 × 31 kg", 30, 1, 2, "8 × 30 kg", []),
        wireRow(0, 1, "Row", "right", "8 × 31 kg", 60, 2, 2, "", []),
        wireRow(1, 0, "Bench", "", "10 × 40 kg", 0, 1, 1, "", [])
    ];
}

function liftWith(sets as Array) as Lift {
    var lift = new Lift();
    lift.takePlan(planMessage("lift-1", 1, 0, 1, 0, 1, sets));
    return lift;
}

function twelveSets() as Array {
    return twelveSetsWithLast("");
}

// Twelve sets, each with the given last time, so the set in hand can have one.
function twelveSetsWithLast(last as String) as Array {
    var sets = [];
    for (var e = 0; e < 12; e++) {
        sets.add(wireRow(e, 0, "Lift " + e, "", (e + 5) + " × 20 kg", 60, 1, 1, last, []));
    }
    return sets;
}

// Set 4 of 12 in hand: three done, the rest ahead.
function fourthOfTwelve() as Lift {
    var lift = liftWith(twelveSets());
    for (var press = 0; press < 6; press++) { lift.forward(100 + press, 0); }
    Test.assertEqual(lift.index, 3);
    Test.assert(!lift.resting);
    return lift;
}

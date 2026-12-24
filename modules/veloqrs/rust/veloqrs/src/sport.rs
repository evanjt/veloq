//! The one sport taxonomy.
//!
//! intervals.icu names a sport with an open string, and the app must not
//! drop an activity it has never heard of, so nothing here is an enum. What
//! it answers is three questions a screen or a query keeps asking of that
//! string: is it cycling, does it measure power, and is its speed shown as a
//! pace. Seven hand-written lists answered them before, in two languages,
//! with memberships of two to nine, so an e-bike ride moved the FTP chart and
//! counted for nothing in the fitness gain the chart explains.
//!
//! TypeScript reads the same lists from `sportTaxonomy.generated.ts`, written
//! by `scripts/generate-sport-taxonomy.ts` from this file and checked by
//! `npm run audit`, so the render path pays no FFI call for a predicate.

/// Every cycling sport intervals.icu records an FTP for.
pub const CYCLING: &[&str] = &[
    "Ride",
    "VirtualRide",
    "MountainBikeRide",
    "GravelRide",
    "EBikeRide",
    "EMountainBikeRide",
    "TrackRide",
    "Cyclocross",
    "Handcycle",
    "Velomobile",
];

/// Running, indoors or out. A treadmill run is a run the way a virtual ride is a ride.
pub const RUNNING: &[&str] = &["Run", "VirtualRun", "TrailRun", "Treadmill"];

/// Sports recorded in a simulated world.
pub const VIRTUAL: &[&str] = &["VirtualRide", "VirtualRun", "VirtualRow"];

/// On foot and shown as a pace, and not a run.
pub const WALKING: &[&str] = &["Walk", "Hike"];

pub const SWIMMING: &[&str] = &["Swim", "OpenWaterSwim"];

/// On foot. intervals.icu stores their cadence as strides a minute, one per
/// pair of steps, and a step is what an athlete on foot counts.
pub const STRIDE_CADENCE: &[&str] = &[
    "Run",
    "VirtualRun",
    "TrailRun",
    "Treadmill",
    "Walk",
    "Hike",
    "Snowshoe",
];

/// Swum, rowed or paddled. Their cadence is strokes a minute as stored.
pub const STROKE_CADENCE: &[&str] = &[
    "Swim",
    "OpenWaterSwim",
    "Rowing",
    "VirtualRow",
    "Kayaking",
    "Canoeing",
    "StandUpPaddling",
];

/// Whether the sport's speed reads as a pace: foot and water sports.
pub fn reads_as_pace(sport: &str) -> bool {
    crate::sport::is_swimming(sport) || crate::sport::shows_pace(sport)
}

/// Sports whose effort is a power number: every cycling sport, and rowing,
/// which the activity chart already opens on power. This list and the family lists below are
/// `cfg(test)` in Rust because `scripts/generate-sport-taxonomy.ts` reads them as text.
#[cfg(test)]
pub const POWER: &[&str] = &[
    "Ride",
    "VirtualRide",
    "MountainBikeRide",
    "GravelRide",
    "EBikeRide",
    "EMountainBikeRide",
    "TrackRide",
    "Cyclocross",
    "Handcycle",
    "Velomobile",
    "Rowing",
    "VirtualRow",
];

// The families every activity is drawn in, one list each in stack order. A
// family is a colour, not a count: it folds the counting families above
// (cycling into ride, swimming into water, walking into foot) and places
// every other sport intervals.icu names. A sport no list holds is Other.

pub const FAMILY_RIDE: &[&str] = CYCLING;
pub const FAMILY_WINTER: &[&str] = &[
    "AlpineSki",
    "Snowboard",
    "NordicSki",
    "BackcountrySki",
    "RollerSki",
    "Snowshoe",
    "IceSkate",
];
pub const FAMILY_RUN: &[&str] = RUNNING;
pub const FAMILY_WATER: &[&str] = &[
    "Swim",
    "OpenWaterSwim",
    "Rowing",
    "VirtualRow",
    "Kayaking",
    "Canoeing",
    "StandUpPaddling",
    "Sail",
    "Windsurf",
    "Kitesurf",
    "Surfing",
];
pub const FAMILY_FOOT: &[&str] = &["Walk", "Hike", "Wheelchair"];
pub const FAMILY_STRENGTH: &[&str] = &[
    "Workout",
    "WeightTraining",
    "Yoga",
    "Pilates",
    "Crossfit",
    "HighIntensityIntervalTraining",
    "Elliptical",
    "StairStepper",
];
pub const FAMILY_OTHER: &[&str] = &[
    "Tennis",
    "Badminton",
    "Pickleball",
    "Racquetball",
    "Squash",
    "TableTennis",
    "Soccer",
    "Golf",
    "RockClimbing",
    "InlineSkate",
    "Skateboard",
    "Other",
];

/// Every family by name, in the order a stack of them is drawn.
pub const FAMILIES: &[(&str, &[&str])] = &[
    ("Ride", FAMILY_RIDE),
    ("Winter", FAMILY_WINTER),
    ("Run", FAMILY_RUN),
    ("Water", FAMILY_WATER),
    ("Foot", FAMILY_FOOT),
    ("Strength", FAMILY_STRENGTH),
    ("Other", FAMILY_OTHER),
];

/// The sport an activity is filed under when nothing names one. It is the
/// Other family every sport no family lists already falls into, so an
/// unreported sport never reaches cycling-only logic.
pub const UNKNOWN: &str = "Other";

/// The sport as reported, or [`UNKNOWN`] when it is absent or empty.
pub fn sport_or_unknown(sport: Option<&str>) -> &str {
    sport.filter(|s| !s.is_empty()).unwrap_or(UNKNOWN)
}

/// Sub-sports drawn in their family's second fixed shade: off-road riding,
/// trail running, paddling and rowing, hiking, nordic and snowshoe, mobility.
#[cfg(test)]
pub const SHADE_2: &[&str] = &[
    "GravelRide",
    "MountainBikeRide",
    "EMountainBikeRide",
    "Cyclocross",
    "TrailRun",
    "Rowing",
    "VirtualRow",
    "Kayaking",
    "Canoeing",
    "StandUpPaddling",
    "Hike",
    "NordicSki",
    "BackcountrySki",
    "RollerSki",
    "Snowshoe",
    "Yoga",
    "Pilates",
];

/// Sub-sports drawn in their family's third fixed shade: indoor riding and
/// running, wind and wave, skating, conditioning.
#[cfg(test)]
pub const SHADE_3: &[&str] = &[
    "VirtualRide",
    "TrackRide",
    "VirtualRun",
    "Treadmill",
    "Sail",
    "Windsurf",
    "Kitesurf",
    "Surfing",
    "IceSkate",
    "Crossfit",
    "HighIntensityIntervalTraining",
    "Elliptical",
    "StairStepper",
];

/// The family a sport is drawn in. A sport no family lists is Other.
pub fn sport_family(sport: &str) -> &'static str {
    FAMILIES
        .iter()
        .find(|(_, sports)| sports.contains(&sport))
        .map_or("Other", |(family, _)| family)
}

/// The family a sport is answered under: the lower-case name every answer
/// carries, as [`sport_family`] gives it capitalised.
pub fn sport_family_key(sport: &str) -> String {
    sport_family(sport).to_lowercase()
}

/// Whether the sport is a strength session, whose FIT file carries exercise
/// sets and which has no track.
pub fn is_strength(sport: &str) -> bool {
    sport == "WeightTraining"
}

pub fn is_cycling(sport: &str) -> bool {
    CYCLING.contains(&sport)
}

/// Whether the sport is ridden or run in a simulated world. Its track is drawn
/// where the virtual route is, which need not be anywhere the athlete has been.
pub fn is_virtual(sport: &str) -> bool {
    VIRTUAL.contains(&sport)
}

pub fn is_running(sport: &str) -> bool {
    RUNNING.contains(&sport)
}

pub fn is_swimming(sport: &str) -> bool {
    SWIMMING.contains(&sport)
}

#[cfg(test)]
pub fn measures_power(sport: &str) -> bool {
    POWER.contains(&sport)
}

/// Whether speed is shown as minutes per kilometre. Swimming has its own pace
/// and its own predicate, per hundred metres rather than per kilometre.
pub fn shows_pace(sport: &str) -> bool {
    RUNNING.contains(&sport) || WALKING.contains(&sport)
}

/// The unit a sport's cadence is shown in. intervals.icu stores one number
/// for every sport, cycles a minute, which is a crank revolution on a bike, a
/// stride on foot and a stroke in the water. A sport no list names keeps the
/// stored cycles, which is revolutions a minute.
pub fn cadence_unit(sport: &str) -> crate::FfiCadenceUnit {
    if STRIDE_CADENCE.contains(&sport) {
        crate::FfiCadenceUnit::StepsPerMinute
    } else if STROKE_CADENCE.contains(&sport) {
        crate::FfiCadenceUnit::StrokesPerMinute
    } else {
        crate::FfiCadenceUnit::Rpm
    }
}

/// [`cadence_per_minute`] as a SQL expression over a stored cadence and the
/// sport column or expression it was recorded under, so an order reads the
/// figure the card shows. `sport` is an expression the caller built, never
/// athlete text.
pub fn cadence_per_minute_sql(stored: &str, sport: &str) -> String {
    let on_foot: Vec<String> = STRIDE_CADENCE.iter().map(|s| format!("'{s}'")).collect();
    format!(
        "(CASE WHEN {sport} IN ({}) THEN ({stored}) * 2.0 ELSE ({stored}) END)",
        on_foot.join(", ")
    )
}

/// A stored cadence in the sport's [`cadence_unit`]: a stride is two steps,
/// and every other unit is the stored number.
pub fn cadence_per_minute(sport: &str, stored: f64) -> f64 {
    match cadence_unit(sport) {
        crate::FfiCadenceUnit::StepsPerMinute => stored * 2.0,
        crate::FfiCadenceUnit::Rpm | crate::FfiCadenceUnit::StrokesPerMinute => stored,
    }
}

/// The sports a query for `sport` should match: its family when it has one,
/// otherwise itself, so an unknown sport still answers for its own rows.
pub fn family_of(sport: &str) -> Vec<&str> {
    for family in [CYCLING, RUNNING, WALKING, SWIMMING] {
        if family.contains(&sport) {
            return family.to_vec();
        }
    }
    vec![sport]
}

/// The sport string for the Sport and SubSport numbers of a FIT session, in
/// the names intervals.icu uses. A pairing no arm names falls to its sport's
/// plain form, and a sport the profile names that no list here holds is
/// `Other`.
pub fn from_fit(sport: Option<u8>, sub_sport: Option<u8>) -> &'static str {
    // SubSport numbers by name, per the FIT profile.
    const MOUNTAIN: u8 = 8;
    const CYCLOCROSS: u8 = 11;
    const HAND_CYCLING: u8 = 12;
    const TRACK_CYCLING: u8 = 13;
    const E_BIKE_FITNESS: u8 = 28;
    const E_BIKE_MOUNTAIN: u8 = 47;
    const GRAVEL: u8 = 46;
    const TRAIL: u8 = 3;
    const OPEN_WATER: u8 = 18;
    const VIRTUAL_ACTIVITY: u8 = 58;
    const BACKCOUNTRY: u8 = 37;
    const STRENGTH: u8 = 20;
    const ELLIPTICAL: u8 = 15;
    const STAIR_CLIMBING: u8 = 16;
    const INDOOR_ROWING: u8 = 14;
    const YOGA: u8 = 43;
    const PILATES: u8 = 44;
    const HIIT: u8 = 70;
    const PICKLEBALL: u8 = 84;
    const SQUASH: u8 = 94;
    const BADMINTON: u8 = 95;
    const RACQUETBALL: u8 = 96;
    const TABLE_TENNIS: u8 = 97;
    let sub = sub_sport.unwrap_or(0);
    match sport {
        Some(1) => match sub {
            TRAIL => "TrailRun",
            VIRTUAL_ACTIVITY => "VirtualRun",
            _ => "Run",
        },
        Some(2) => match sub {
            MOUNTAIN => "MountainBikeRide",
            CYCLOCROSS => "Cyclocross",
            HAND_CYCLING => "Handcycle",
            TRACK_CYCLING => "TrackRide",
            GRAVEL => "GravelRide",
            E_BIKE_FITNESS => "EBikeRide",
            E_BIKE_MOUNTAIN => "EMountainBikeRide",
            VIRTUAL_ACTIVITY => "VirtualRide",
            _ => "Ride",
        },
        Some(21) => match sub {
            E_BIKE_MOUNTAIN => "EMountainBikeRide",
            _ => "EBikeRide",
        },
        Some(4) => match sub {
            ELLIPTICAL => "Elliptical",
            STAIR_CLIMBING => "StairStepper",
            INDOOR_ROWING => "Rowing",
            STRENGTH => "WeightTraining",
            YOGA => "Yoga",
            PILATES => "Pilates",
            HIIT => "HighIntensityIntervalTraining",
            _ => "Workout",
        },
        Some(10) => match sub {
            STRENGTH => "WeightTraining",
            YOGA => "Yoga",
            PILATES => "Pilates",
            HIIT => "HighIntensityIntervalTraining",
            _ => "Workout",
        },
        Some(5) => match sub {
            OPEN_WATER => "OpenWaterSwim",
            _ => "Swim",
        },
        Some(11) => "Walk",
        Some(17) => "Hike",
        Some(48) => "StairStepper",
        Some(62) => "HighIntensityIntervalTraining",
        Some(64) => match sub {
            PICKLEBALL => "Pickleball",
            SQUASH => "Squash",
            BADMINTON => "Badminton",
            RACQUETBALL => "Racquetball",
            TABLE_TENNIS => "TableTennis",
            _ => "Other",
        },
        Some(65 | 66) => "Wheelchair",
        Some(88) => "Canoeing",
        Some(35) => "Snowshoe",
        Some(12) => "NordicSki",
        Some(13) => match sub {
            BACKCOUNTRY => "BackcountrySki",
            _ => "AlpineSki",
        },
        Some(14) => "Snowboard",
        Some(15) => "Rowing",
        Some(19 | 41) => "Kayaking",
        Some(37) => "StandUpPaddling",
        Some(32) => "Sail",
        Some(43) => "Windsurf",
        Some(44) => "Kitesurf",
        Some(38) => "Surfing",
        Some(33) => "IceSkate",
        Some(30) => "InlineSkate",
        Some(8) => "Tennis",
        Some(7) => "Soccer",
        Some(25) => "Golf",
        Some(31) => "RockClimbing",
        _ => "Other",
    }
}

/// The profile's Sport and SubSport numbers a file writes for a sport in the
/// names intervals.icu uses: the inverse of [`from_fit`]. A sport with no
/// profile number is `(0, 0)`, the generic sport.
///
/// Every name `from_fit` returns reads back as itself, except `Treadmill`,
/// which the profile numbers as a run with sub-sport 1 and which `from_fit`
/// reads as `Run`, and `Velomobile`, which the profile has no number for and
/// which is written as a plain ride.
pub fn to_fit(sport: &str) -> (u8, u8) {
    match sport {
        "Run" => (1, 0),
        "Treadmill" => (1, 1),
        "TrailRun" => (1, 3),
        "VirtualRun" => (1, 58),
        "Ride" | "Velomobile" => (2, 0),
        "MountainBikeRide" => (2, 8),
        "Cyclocross" => (2, 11),
        "Handcycle" => (2, 12),
        "TrackRide" => (2, 13),
        "EBikeRide" => (2, 28),
        "GravelRide" => (2, 46),
        "EMountainBikeRide" => (2, 47),
        "VirtualRide" => (2, 58),
        "Workout" => (4, 0),
        "Rowing" => (15, 0),
        "Elliptical" => (4, 15),
        "StairStepper" => (4, 16),
        "WeightTraining" => (4, 20),
        "Yoga" => (4, 43),
        "Pilates" => (4, 44),
        "HighIntensityIntervalTraining" => (4, 70),
        "Swim" => (5, 0),
        "OpenWaterSwim" => (5, 18),
        "Soccer" => (7, 0),
        "Tennis" => (8, 0),
        "Walk" => (11, 0),
        "NordicSki" => (12, 0),
        "AlpineSki" => (13, 0),
        "BackcountrySki" => (13, 37),
        "Snowboard" => (14, 0),
        "Hike" => (17, 0),
        "Golf" => (25, 0),
        "InlineSkate" => (30, 0),
        "RockClimbing" => (31, 0),
        "Sail" => (32, 0),
        "IceSkate" => (33, 0),
        "Snowshoe" => (35, 0),
        "StandUpPaddling" => (37, 0),
        "Surfing" => (38, 0),
        "Kayaking" => (41, 0),
        "Windsurf" => (43, 0),
        "Kitesurf" => (44, 0),
        "Wheelchair" => (65, 0),
        "Pickleball" => (64, 84),
        "Squash" => (64, 94),
        "Badminton" => (64, 95),
        "Racquetball" => (64, 96),
        "TableTennis" => (64, 97),
        "Canoeing" => (88, 0),
        _ => (0, 0),
    }
}

/// Every type key a Garmin list or export names a ride by, every export
/// index label that is not a sport name with spaces or hyphens in it, English
/// or German, and every exercise type a phone's health store sends, with the
/// sport intervals.icu names it by. The health entries are Apple Health's words
/// as its reader sends them and Health Connect's exercise session and segment
/// constants. Entries compare through [`label_key`], so case and separators do
/// not matter.
///
/// An indoor ride is a `Ride`, as `from_fit` reads the same file's indoor
/// sub-sport. A breathing session and an unnamed activity are `Other`, which
/// is what a sport no family lists reads as anyway. A health type's single
/// weighted lift is `WeightTraining`, and skiing without its kind is not here:
/// it is read from the route that carries it.
pub const TYPE_LABELS: &[(&str, &str)] = &[
    ("cycling", "Ride"),
    ("biking", "Ride"),
    ("bike", "Ride"),
    ("road_biking", "Ride"),
    ("indoor_cycling", "Ride"),
    ("recumbent_cycling", "Ride"),
    ("bmx", "Ride"),
    ("virtual_ride", "VirtualRide"),
    ("gravel_cycling", "GravelRide"),
    ("mountain_biking", "MountainBikeRide"),
    ("downhill_biking", "MountainBikeRide"),
    ("e_bike_fitness", "EBikeRide"),
    ("e_bike_mountain", "EMountainBikeRide"),
    ("cyclocross", "Cyclocross"),
    ("track_cycling", "TrackRide"),
    ("hand_cycling", "Handcycle"),
    ("running", "Run"),
    ("street_running", "Run"),
    ("track_running", "Run"),
    ("indoor_running", "Run"),
    ("ultra_run", "Run"),
    ("obstacle_run", "Run"),
    ("treadmill_running", "Treadmill"),
    ("trail_running", "TrailRun"),
    ("virtual_run", "VirtualRun"),
    ("walking", "Walk"),
    ("casual_walking", "Walk"),
    ("speed_walking", "Walk"),
    ("indoor_walking", "Walk"),
    ("hiking", "Hike"),
    ("rucking", "Hike"),
    ("wheelchair_push_walk", "Wheelchair"),
    ("wheelchair_push_run", "Wheelchair"),
    ("wheelchair_run_pace", "Wheelchair"),
    ("wheelchair_walk_pace", "Wheelchair"),
    ("swimming", "Swim"),
    ("lap_swimming", "Swim"),
    ("open_water_swimming", "OpenWaterSwim"),
    ("fitness_equipment", "Workout"),
    ("cardio_training", "Workout"),
    ("indoor_cardio", "Workout"),
    ("strength_training", "WeightTraining"),
    ("elliptical", "Elliptical"),
    ("stair_climbing", "StairStepper"),
    ("floor_climbing", "StairStepper"),
    ("yoga", "Yoga"),
    ("pilates", "Pilates"),
    ("hiit", "HighIntensityIntervalTraining"),
    ("breathwork", "Other"),
    ("meditation", "Other"),
    ("other", "Other"),
    ("resort_skiing_snowboarding_ws", "AlpineSki"),
    ("resort_skiing", "AlpineSki"),
    ("resort_snowboarding", "Snowboard"),
    ("backcountry_skiing", "BackcountrySki"),
    ("backcountry_skiing_snowboarding_ws", "BackcountrySki"),
    ("backcountry_snowboarding", "BackcountrySki"),
    ("cross_country_skiing_ws", "NordicSki"),
    ("skate_skiing_ws", "NordicSki"),
    ("snow_shoe_ws", "Snowshoe"),
    ("ice_skating", "IceSkate"),
    ("inline_skating", "InlineSkate"),
    ("indoor_rowing", "Rowing"),
    ("rowing", "Rowing"),
    ("kayaking", "Kayaking"),
    ("whitewater_rafting_kayaking", "Kayaking"),
    ("stand_up_paddleboarding", "StandUpPaddling"),
    ("surfing", "Surfing"),
    ("kiteboarding", "Kitesurf"),
    ("windsurfing", "Windsurf"),
    ("sailing", "Sail"),
    ("tennis", "Tennis"),
    ("pickleball", "Pickleball"),
    ("badminton", "Badminton"),
    ("squash", "Squash"),
    ("racquetball", "Racquetball"),
    ("table_tennis", "TableTennis"),
    ("golf", "Golf"),
    ("soccer", "Soccer"),
    ("rock_climbing", "RockClimbing"),
    ("bouldering", "RockClimbing"),
    ("indoor_climbing", "RockClimbing"),
    ("Rock Climb", "RockClimbing"),
    // Apple Health, as its reader names each type.
    ("biking", "Ride"),
    ("biking_stationary", "Ride"),
    ("running_treadmill", "Treadmill"),
    (
        "high_intensity_interval_training",
        "HighIntensityIntervalTraining",
    ),
    ("traditional_strength_training", "WeightTraining"),
    ("cross_country_skiing", "NordicSki"),
    ("downhill_skiing", "AlpineSki"),
    ("alpine_skiing", "AlpineSki"),
    ("snowboarding", "Snowboard"),
    ("snowshoeing", "Snowshoe"),
    ("paddling", "Kayaking"),
    ("climbing", "RockClimbing"),
    // Health Connect's session types beyond the ones above.
    ("swimming_pool", "Swim"),
    ("swimming_open_water", "OpenWaterSwim"),
    ("rowing_machine", "Rowing"),
    ("stair_climbing_machine", "StairStepper"),
    ("weightlifting", "WeightTraining"),
    ("calisthenics", "Workout"),
    ("wheelchair", "Wheelchair"),
    // Health Connect's single lifts, which it names as segment types.
    ("arm_curl", "WeightTraining"),
    ("barbell_shoulder_press", "WeightTraining"),
    ("bench_press", "WeightTraining"),
    ("deadlift", "WeightTraining"),
    ("double_arm_triceps_extension", "WeightTraining"),
    ("dumbbell_curl_left_arm", "WeightTraining"),
    ("dumbbell_curl_right_arm", "WeightTraining"),
    ("dumbbell_front_raise", "WeightTraining"),
    ("dumbbell_lateral_raise", "WeightTraining"),
    ("dumbbell_row", "WeightTraining"),
    ("dumbbell_triceps_extension_left_arm", "WeightTraining"),
    ("dumbbell_triceps_extension_right_arm", "WeightTraining"),
    ("dumbbell_triceps_extension_two_arm", "WeightTraining"),
    ("front_raise", "WeightTraining"),
    ("hip_thrust", "WeightTraining"),
    ("kettlebell_swing", "WeightTraining"),
    ("lateral_raise", "WeightTraining"),
    ("lat_pull_down", "WeightTraining"),
    ("leg_curl", "WeightTraining"),
    ("leg_extension", "WeightTraining"),
    ("leg_press", "WeightTraining"),
    ("lunge", "WeightTraining"),
    ("shoulder_press", "WeightTraining"),
    ("single_arm_triceps_extension", "WeightTraining"),
    ("squat", "WeightTraining"),
    ("Fahrt", "Ride"),
    ("Radfahrt", "Ride"),
    ("Virtuelle Fahrt", "VirtualRide"),
    ("Virtuelle Radfahrt", "VirtualRide"),
    ("E-Bike-Fahrt", "EBikeRide"),
    ("Mountainbike-Fahrt", "MountainBikeRide"),
    ("E-Mountainbike-Fahrt", "EMountainBikeRide"),
    ("Gravel-Fahrt", "GravelRide"),
    ("Lauf", "Run"),
    ("Virtueller Lauf", "VirtualRun"),
    ("Traillauf", "TrailRun"),
    ("Laufband", "Treadmill"),
    ("Spaziergang", "Walk"),
    ("Gehen", "Walk"),
    ("Wanderung", "Hike"),
    ("Wandern", "Hike"),
    ("Schwimmen", "Swim"),
    ("Freiwasserschwimmen", "OpenWaterSwim"),
    ("Training", "Workout"),
    ("Krafttraining", "WeightTraining"),
    ("Crosstrainer", "Elliptical"),
    ("Ski Alpin", "AlpineSki"),
    ("Alpinski", "AlpineSki"),
    ("Skitour", "BackcountrySki"),
    ("Langlauf", "NordicSki"),
    ("Skilanglauf", "NordicSki"),
    ("Schneeschuhwandern", "Snowshoe"),
    ("Snowboarden", "Snowboard"),
    ("Eislaufen", "IceSkate"),
    ("Inlineskaten", "InlineSkate"),
    ("Rudern", "Rowing"),
    ("Kajak", "Kayaking"),
    ("Kajakfahren", "Kayaking"),
    ("Kanufahren", "Canoeing"),
    ("Segeln", "Sail"),
    ("Surfen", "Surfing"),
    ("Klettern", "RockClimbing"),
    ("Fußball", "Soccer"),
    ("Sonstiges", "Other"),
];

/// A label folded for comparison: letters and digits only, lower case.
fn label_key(label: &str) -> String {
    label
        .chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

/// Whether two labels name the same type once case and separators are set aside.
pub fn same_label(a: &str, b: &str) -> bool {
    label_key(a) == label_key(b)
}

/// The sport intervals.icu names a ride by, from a Garmin type key, an export
/// index label in [`TYPE_LABELS`], a health store's exercise type, or a sport
/// name written with spaces or hyphens such as `Virtual Ride`. A label none of
/// them names reads as `Other`.
pub fn from_type_key(type_key: &str) -> &'static str {
    let key = label_key(type_key);
    TYPE_LABELS
        .iter()
        .map(|(label, sport)| (*label, *sport))
        .chain(
            FAMILIES
                .iter()
                .flat_map(|(_, list)| list.iter().map(|sport| (*sport, *sport))),
        )
        .find(|(label, _)| label_key(label) == key)
        .map_or(UNKNOWN, |(_, sport)| sport)
}

/// The FIT Sport and SubSport numbers for the sport an export's index names,
/// read through [`from_type_key`]. `None` for a label naming no sport, or a
/// sport the profile has no number for, which leaves the ride's sport to its
/// file.
pub fn listed_fit(label: &str) -> Option<(u8, u8)> {
    Some(to_fit(from_type_key(label))).filter(|numbers| *numbers != (0, 0))
}

/// Sports whose elevation is not the athlete's own climbing: assisted, or simulated.
pub(crate) const UNPOWERED_ELEVATION_EXCLUDED: &[&str] = &[
    "EBikeRide",
    "EMountainBikeRide",
    "VirtualRide",
    "VirtualRun",
    "Treadmill",
];

/// The sports a climbing best for `sport` counts: its family less the assisted
/// and virtual ones. Hike and Walk are their own family, so a run never counts them.
pub fn climbing_family(sport: &str) -> Vec<&str> {
    family_of(sport)
        .into_iter()
        .filter(|s| !UNPOWERED_ELEVATION_EXCLUDED.contains(s))
        .collect()
}

/// `'Ride', 'VirtualRide'` for a SQL `IN` list, quotes escaped.
pub fn sql_list(sports: &[&str]) -> String {
    sports
        .iter()
        .map(|s| format!("'{}'", s.replace('\'', "''")))
        .collect::<Vec<_>>()
        .join(", ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_shade_names_a_sport_of_a_family_and_other_has_none() {
        for sport in SHADE_2.iter().chain(SHADE_3) {
            assert_ne!(sport_family(sport), "Other", "{sport}");
        }
        for sport in SHADE_2 {
            assert!(!SHADE_3.contains(sport), "{sport} has two shades");
        }
    }

    /// Scenario: an export's index or a Garmin list names a ride's sport by a
    /// type key or a label, in English or German, which the import uses when
    /// the file names none.
    ///
    /// Expected behaviour: each reads to the sport it names, a word naming no
    /// sport reads as Other, and the FIT numbers the index hands the import are
    /// that sport's own, or none for a sport with no profile number.
    #[test]
    fn an_index_label_reads_to_the_sport_it_names() {
        let cases = [
            ("Ride", "Ride"),
            ("Virtual Ride", "VirtualRide"),
            ("E-Bike Ride", "EBikeRide"),
            ("Weight Training", "WeightTraining"),
            ("Trail Run", "TrailRun"),
            ("Hike", "Hike"),
            ("Alpine Ski", "AlpineSki"),
            ("Backcountry Ski", "BackcountrySki"),
            ("Snowshoe", "Snowshoe"),
            ("Rock Climb", "RockClimbing"),
            ("HIIT", "HighIntensityIntervalTraining"),
            ("running", "Run"),
            ("road_biking", "Ride"),
            ("mountain_biking", "MountainBikeRide"),
            ("indoor_cycling", "Ride"),
            ("virtual_ride", "VirtualRide"),
            ("treadmill_running", "Treadmill"),
            ("hiking", "Hike"),
            ("strength_training", "WeightTraining"),
            ("resort_snowboarding", "Snowboard"),
            ("resort_skiing_snowboarding_ws", "AlpineSki"),
            ("backcountry_skiing", "BackcountrySki"),
            ("cross_country_skiing_ws", "NordicSki"),
            ("snow_shoe_ws", "Snowshoe"),
            ("elliptical", "Elliptical"),
            ("indoor_rowing", "Rowing"),
            ("yoga", "Yoga"),
            ("hiit", "HighIntensityIntervalTraining"),
            ("rock_climbing", "RockClimbing"),
            ("breathwork", "Other"),
            ("other", "Other"),
            ("Radfahrt", "Ride"),
            ("Virtuelle Radfahrt", "VirtualRide"),
            ("Lauf", "Run"),
            ("Krafttraining", "WeightTraining"),
            ("Ski Alpin", "AlpineSki"),
            ("Schneeschuhwandern", "Snowshoe"),
            ("Klettern", "RockClimbing"),
            ("Other", "Other"),
            ("Nebel", "Other"),
            ("", "Other"),
        ];
        for (label, sport) in cases {
            assert_eq!(from_type_key(label), sport, "{label:?}");
            let numbers = Some(to_fit(sport)).filter(|n| *n != (0, 0));
            assert_eq!(listed_fit(label), numbers, "{label:?}");
        }
    }

    #[test]
    fn every_type_label_names_a_listed_sport_once() {
        let mut seen = std::collections::HashSet::new();
        for (label, sport) in TYPE_LABELS {
            assert!(
                FAMILIES.iter().any(|(_, list)| list.contains(sport)),
                "{label} maps to {sport}, which no family lists"
            );
            assert!(seen.insert(label_key(label)), "{label} is listed twice");
        }
    }

    /// Scenario: a Garmin original names its sport by profile numbers, and the
    /// stored activity is typed by the string every screen keys on.
    ///
    /// Expected behaviour: each pairing lands on a sport the taxonomy lists, and
    /// the ones the app reads by family land in the family they belong to.
    #[test]
    fn a_fit_sport_maps_to_a_listed_sport() {
        let cases = [
            (Some(2), Some(0), "Ride"),
            (Some(2), None, "Ride"),
            (Some(2), Some(6), "Ride"),
            (Some(2), Some(8), "MountainBikeRide"),
            (Some(2), Some(46), "GravelRide"),
            (Some(2), Some(58), "VirtualRide"),
            (Some(21), Some(0), "EBikeRide"),
            (Some(1), Some(1), "Run"),
            (Some(1), Some(3), "TrailRun"),
            (Some(5), Some(17), "Swim"),
            (Some(5), Some(18), "OpenWaterSwim"),
            (Some(17), None, "Hike"),
            (Some(10), Some(20), "WeightTraining"),
            (Some(10), Some(0), "Workout"),
            (Some(4), Some(15), "Elliptical"),
            (Some(10), Some(70), "HighIntensityIntervalTraining"),
            (Some(4), Some(70), "HighIntensityIntervalTraining"),
            (Some(10), Some(62), "Workout"),
            (Some(4), Some(62), "Workout"),
            (Some(62), None, "HighIntensityIntervalTraining"),
            (Some(62), Some(70), "HighIntensityIntervalTraining"),
            (Some(48), None, "StairStepper"),
            (Some(64), Some(84), "Pickleball"),
            (Some(64), Some(94), "Squash"),
            (Some(64), Some(95), "Badminton"),
            (Some(64), Some(96), "Racquetball"),
            (Some(64), Some(97), "TableTennis"),
            (Some(64), None, "Other"),
            (Some(65), None, "Wheelchair"),
            (Some(66), None, "Wheelchair"),
            (Some(88), None, "Canoeing"),
            (Some(0), None, "Other"),
            (None, None, "Other"),
            (Some(200), None, "Other"),
        ];
        for (sport, sub, want) in cases {
            assert_eq!(from_fit(sport, sub), want, "{sport:?} {sub:?}");
        }
        for sport in 0..=u8::MAX {
            for sub in [
                0, 3, 6, 8, 11, 14, 15, 16, 18, 20, 28, 37, 43, 44, 46, 47, 58, 62, 70,
            ] {
                let mapped = from_fit(Some(sport), Some(sub));
                assert!(
                    mapped == "Other" || FAMILIES.iter().any(|(_, list)| list.contains(&mapped)),
                    "{sport} {sub} mapped to {mapped}, which no family lists"
                );
            }
        }
        assert!(is_cycling(from_fit(Some(2), Some(13))));
        assert!(is_virtual(from_fit(Some(2), Some(58))));
    }

    /// Scenario: a recorded file names its sport by the numbers `to_fit`
    /// gives, and the engine reads them back with `from_fit`.
    ///
    /// Expected behaviour: every cycling and running sport, and every other
    /// sport `from_fit` can name, reads back as itself, bar the two the
    /// profile cannot tell apart.
    #[test]
    fn a_written_sport_reads_back_as_itself() {
        // Sports the profile numbers that the writer once left at (0, 0), which
        // a file then read back as Other. Each now has its own pair.
        for name in [
            "Wheelchair",
            "Pickleball",
            "Squash",
            "Badminton",
            "Racquetball",
            "TableTennis",
            "Canoeing",
        ] {
            assert_ne!(to_fit(name), (0, 0), "{name} is written with no sport");
        }
        let unreadable = ["Treadmill", "Velomobile"];
        let every_name = CYCLING
            .iter()
            .chain(RUNNING)
            .chain(FAMILY_STRENGTH)
            .chain(FAMILY_WATER)
            .chain(FAMILY_WINTER)
            .chain(FAMILY_FOOT)
            .chain(FAMILY_OTHER);
        for name in every_name.filter(|n| !unreadable.contains(n)) {
            let (sport, sub) = to_fit(name);
            let read = from_fit(Some(sport), Some(sub));
            if sport == 0 {
                assert_eq!(read, "Other", "{name} has no profile number");
            } else {
                assert_eq!(read, *name, "{name} wrote {sport} {sub}");
            }
        }
        assert_eq!(to_fit("Treadmill"), (1, 1));
        assert_eq!(to_fit("Velomobile"), to_fit("Ride"));
        assert_eq!(to_fit("Kitesurf"), (44, 0));
        assert_eq!(to_fit("Unlisted"), (0, 0));
    }

    #[test]
    fn climbing_bests_drop_assisted_and_virtual_sports() {
        let ride = climbing_family("Ride");
        assert!(ride.contains(&"Ride") && ride.contains(&"GravelRide"));
        assert!(!ride.contains(&"EBikeRide") && !ride.contains(&"VirtualRide"));
        assert_eq!(climbing_family("VirtualRide"), ride);
        assert_eq!(climbing_family("Run"), vec!["Run", "TrailRun"]);
        assert!(!climbing_family("Run").contains(&"Treadmill"));
        assert_eq!(climbing_family("Hike"), vec!["Walk", "Hike"]);
        assert_eq!(climbing_family("Kayaking"), vec!["Kayaking"]);
    }

    #[test]
    fn every_cycling_sport_measures_power_and_is_not_a_pace() {
        for sport in CYCLING {
            assert!(is_cycling(sport), "{sport}");
            assert!(measures_power(sport), "{sport}");
            assert!(!shows_pace(sport), "{sport}");
            assert!(!is_running(sport) && !is_swimming(sport), "{sport}");
        }
    }

    #[test]
    fn the_sql_list_quotes_each_sport_and_escapes_a_quote() {
        assert_eq!(sql_list(&["Ride", "Run"]), "'Ride', 'Run'");
        assert_eq!(sql_list(&["O'Run"]), "'O''Run'");
        assert_eq!(sql_list(&[]), "");
    }
}

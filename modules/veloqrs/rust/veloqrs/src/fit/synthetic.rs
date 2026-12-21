//! A writer of activity FIT files built to the FIT profile, for tests that
//! need a ride or a run with the sensor streams and session totals a device
//! writes. Nothing here is read from an athlete's file: every number is
//! invented and the positions sit on an arbitrary meridian line.

use crate::fit::write::{
    BASE_ENUM, BASE_SINT8, BASE_SINT32, BASE_STRING, BASE_UINT8, BASE_UINT16, BASE_UINT32,
    BASE_UINT32Z, FIT_EPOCH_UNIX, INVALID_SINT8, INVALID_SINT32, INVALID_UINT8, INVALID_UINT16,
    INVALID_UINT32, definition, wrap,
};

/// One `record` message. A field left `None` is written as the FIT invalid
/// value, which is how a device writes a sensor it has no reading from.
#[derive(Debug, Clone, Default)]
pub(crate) struct Sample {
    /// Seconds after the ride's start.
    pub at: u32,
    pub position: Option<(f64, f64)>,
    pub altitude: Option<f64>,
    pub heart_rate: Option<u8>,
    pub cadence: Option<u8>,
    pub distance: Option<f64>,
    pub speed: Option<f64>,
    pub power: Option<u16>,
    /// Degrees Celsius, which a sensor may read below zero.
    pub temperature: Option<f64>,
}

/// The session message's totals. `None` is written as invalid.
#[derive(Debug, Clone, Default)]
pub(crate) struct SessionTotals {
    pub elapsed_secs: Option<f64>,
    pub timer_secs: Option<f64>,
    pub distance: Option<f64>,
    pub ascent: Option<u16>,
    pub avg_speed: Option<f64>,
    pub max_speed: Option<f64>,
    pub avg_heart_rate: Option<u8>,
    pub max_heart_rate: Option<u8>,
    pub avg_cadence: Option<u8>,
    pub max_cadence: Option<u8>,
    pub avg_power: Option<u16>,
    pub max_power: Option<u16>,
    pub calories: Option<u16>,
    /// Degrees Celsius.
    pub avg_temperature: Option<f64>,
}

/// The athlete figures a device writes in its `zones_target`, `user_profile`
/// and `time_in_zone` messages. A message with none of its figures set is not
/// written.
#[derive(Debug, Clone, Default)]
pub(crate) struct Thresholds {
    pub ftp: Option<u16>,
    pub threshold_hr: Option<u8>,
    pub max_hr: Option<u8>,
    pub resting_hr: Option<u8>,
    pub weight_kg: Option<f64>,
    /// The profile's `gender` number: 0 female, 1 male.
    pub gender: Option<u8>,
    /// The profile's `age` in years.
    pub age: Option<u8>,
    /// The profile's `hr_calc_type` number.
    pub hr_calc_type: Option<u8>,
    /// The profile's `pwr_calc_type` number.
    pub pwr_calc_type: Option<u8>,
    /// The upper bpm edge of each heart rate zone.
    pub hr_zone_bounds: Vec<u8>,
}

#[derive(Debug, Clone)]
pub(crate) struct Activity {
    /// The start in Unix seconds, UTC.
    pub start_unix: i64,
    /// Local wall clock minus UTC, in seconds.
    pub utc_offset_secs: i64,
    /// The profile's Sport number.
    pub sport: u8,
    /// The profile's SubSport number.
    pub sub_sport: u8,
    pub samples: Vec<Sample>,
    pub totals: SessionTotals,
    /// The recording device as a `file_id` message holds it, the profile's
    /// manufacturer and product numbers. `None` writes no `file_id`.
    pub device: Option<(u16, u16)>,
    /// The recording device's serial number and the time the file was created,
    /// in Unix seconds, as the `file_id` message holds them. `None` writes
    /// neither.
    pub serial: Option<u32>,
    pub time_created: Option<i64>,
    /// Further session messages written after the first, which is how a
    /// multisport recording holds its later legs.
    pub legs: Vec<Leg>,
    /// The athlete figures the device holds, written before the session.
    pub thresholds: Option<Thresholds>,
    /// The `lap` messages, written between the records and the session.
    pub laps: Vec<Lap>,
    /// A developer field every `record` message carries, as running-power and
    /// trainer-app files write them.
    pub developer_field: Option<DeveloperField>,
}

/// A developer field: a named one-byte value on each `record`, declared by a
/// `developer_data_id` and a `field_description` message before the records.
#[derive(Debug, Clone)]
pub(crate) struct DeveloperField {
    pub name: String,
    /// One value per sample, in order.
    pub values: Vec<u8>,
}

/// One `lap` message. `None` is written as invalid.
#[derive(Debug, Clone, Default)]
pub(crate) struct Lap {
    /// Seconds after the ride's start.
    pub start: u32,
    pub elapsed_secs: f64,
    pub timer_secs: Option<f64>,
    pub distance: Option<f64>,
    pub avg_speed: Option<f64>,
    pub avg_heart_rate: Option<u8>,
    pub avg_power: Option<u16>,
    pub max_power: Option<u16>,
}

/// One further session message.
#[derive(Debug, Clone)]
pub(crate) struct Leg {
    pub sport: u8,
    pub sub_sport: u8,
    pub totals: SessionTotals,
}

impl Activity {
    /// The FIT file: an activity message, a session and the records.
    pub(crate) fn to_fit(&self) -> Vec<u8> {
        let mut data = Vec::new();
        self.write_file_id(&mut data);
        self.write_thresholds(&mut data);
        self.write_developer_declaration(&mut data);
        self.write_records(&mut data);
        self.write_laps(&mut data);
        self.write_session(&mut data);
        self.write_activity(&mut data);
        wrap(data)
    }

    fn write_file_id(&self, out: &mut Vec<u8>) {
        if self.device.is_none() && self.serial.is_none() && self.time_created.is_none() {
            return;
        }
        let mut fields = vec![(0, 1, BASE_ENUM)];
        let mut values = vec![4u8];
        if let Some((manufacturer, product)) = self.device {
            fields.extend([(1, 2, BASE_UINT16), (2, 2, BASE_UINT16)]);
            values.extend_from_slice(&manufacturer.to_le_bytes());
            values.extend_from_slice(&product.to_le_bytes());
        }
        if let Some(serial) = self.serial {
            fields.push((3, 4, BASE_UINT32Z));
            values.extend_from_slice(&serial.to_le_bytes());
        }
        if let Some(created) = self.time_created {
            fields.push((4, 4, BASE_UINT32));
            values.extend_from_slice(&((created - FIT_EPOCH_UNIX) as u32).to_le_bytes());
        }
        definition(out, 3, 0, &fields);
        out.push(3);
        out.extend(values);
    }

    fn write_thresholds(&self, out: &mut Vec<u8>) {
        let Some(t) = &self.thresholds else {
            return;
        };
        if t.ftp.is_some() || t.threshold_hr.is_some() || t.max_hr.is_some() {
            definition(
                out,
                4,
                7,
                &[
                    (1, 1, BASE_UINT8),
                    (2, 1, BASE_UINT8),
                    (3, 2, BASE_UINT16),
                    (5, 1, BASE_ENUM),
                    (7, 1, BASE_ENUM),
                ],
            );
            out.push(4);
            out.push(t.max_hr.unwrap_or(INVALID_UINT8));
            out.push(t.threshold_hr.unwrap_or(INVALID_UINT8));
            out.extend_from_slice(&t.ftp.unwrap_or(INVALID_UINT16).to_le_bytes());
            out.push(t.hr_calc_type.unwrap_or(INVALID_UINT8));
            out.push(t.pwr_calc_type.unwrap_or(INVALID_UINT8));
        }
        if t.weight_kg.is_some() || t.resting_hr.is_some() || t.gender.is_some() || t.age.is_some()
        {
            definition(
                out,
                5,
                3,
                &[
                    (1, 1, BASE_ENUM),
                    (2, 1, BASE_UINT8),
                    (4, 2, BASE_UINT16),
                    (8, 1, BASE_UINT8),
                ],
            );
            out.push(5);
            out.push(t.gender.unwrap_or(INVALID_UINT8));
            out.push(t.age.unwrap_or(INVALID_UINT8));
            out.extend_from_slice(&scaled_u16(t.weight_kg.map(|v| v * 10.0)).to_le_bytes());
            out.push(t.resting_hr.unwrap_or(INVALID_UINT8));
        }
        if !t.hr_zone_bounds.is_empty() {
            definition(
                out,
                6,
                216,
                &[(6, t.hr_zone_bounds.len() as u8, BASE_UINT8)],
            );
            out.push(6);
            out.extend_from_slice(&t.hr_zone_bounds);
        }
    }

    fn fit_time(&self, offset: i64) -> u32 {
        (self.start_unix + offset - FIT_EPOCH_UNIX) as u32
    }

    fn write_developer_declaration(&self, out: &mut Vec<u8>) {
        let Some(field) = &self.developer_field else {
            return;
        };
        definition(out, 7, 207, &[(3, 1, BASE_UINT8)]);
        out.push(7);
        out.push(0);
        let name_len = (field.name.len() + 1) as u8;
        definition(
            out,
            8,
            206,
            &[
                (0, 1, BASE_UINT8),
                (1, 1, BASE_UINT8),
                (2, 1, BASE_UINT8),
                (3, name_len, BASE_STRING),
            ],
        );
        out.push(8);
        out.extend_from_slice(&[0, 0, BASE_UINT8]);
        out.extend_from_slice(field.name.as_bytes());
        out.push(0);
    }

    fn write_records(&self, out: &mut Vec<u8>) {
        let fields = [
            (253, 4, BASE_UINT32),
            (0, 4, BASE_SINT32),
            (1, 4, BASE_SINT32),
            (2, 2, BASE_UINT16),
            (3, 1, BASE_UINT8),
            (4, 1, BASE_UINT8),
            (5, 4, BASE_UINT32),
            (6, 2, BASE_UINT16),
            (7, 2, BASE_UINT16),
            (13, 1, BASE_SINT8),
        ];
        // A definition with developer fields sets bit 5 of its header and
        // lists them after the fields: number, size and developer data index.
        out.push(
            0x40 | if self.developer_field.is_some() {
                0x20
            } else {
                0
            },
        );
        out.push(0);
        out.push(0);
        out.extend_from_slice(&20u16.to_le_bytes());
        out.push(fields.len() as u8);
        for (number, size, base) in fields {
            out.extend_from_slice(&[number, size, base]);
        }
        if self.developer_field.is_some() {
            out.extend_from_slice(&[1, 0, 1, 0]); // one field: number 0, one byte, developer data 0
        }
        for (i, s) in self.samples.iter().enumerate() {
            out.push(0);
            out.extend_from_slice(&self.fit_time(i64::from(s.at)).to_le_bytes());
            let (lat, lng) = match s.position {
                Some((lat, lng)) => (semicircles(lat), semicircles(lng)),
                None => (INVALID_SINT32, INVALID_SINT32),
            };
            out.extend_from_slice(&lat.to_le_bytes());
            out.extend_from_slice(&lng.to_le_bytes());
            // altitude is scaled by 5 with an offset of 500 m
            out.extend_from_slice(&scaled_u16(s.altitude.map(|a| (a + 500.0) * 5.0)).to_le_bytes());
            out.push(s.heart_rate.unwrap_or(INVALID_UINT8));
            out.push(s.cadence.unwrap_or(INVALID_UINT8));
            out.extend_from_slice(&scaled_u32(s.distance.map(|d| d * 100.0)).to_le_bytes());
            out.extend_from_slice(&scaled_u16(s.speed.map(|v| v * 1000.0)).to_le_bytes());
            out.extend_from_slice(&s.power.unwrap_or(INVALID_UINT16).to_le_bytes());
            out.push(scaled_i8(s.temperature));
            if let Some(field) = &self.developer_field {
                out.push(field.values[i]);
            }
        }
    }

    fn write_laps(&self, out: &mut Vec<u8>) {
        if self.laps.is_empty() {
            return;
        }
        definition(
            out,
            5,
            19,
            &[
                (253, 4, BASE_UINT32),
                (2, 4, BASE_UINT32),
                (7, 4, BASE_UINT32),
                (8, 4, BASE_UINT32),
                (9, 4, BASE_UINT32),
                (13, 2, BASE_UINT16),
                (15, 1, BASE_UINT8),
                (19, 2, BASE_UINT16),
                (20, 2, BASE_UINT16),
            ],
        );
        for lap in &self.laps {
            out.push(5);
            let end = i64::from(lap.start) + lap.elapsed_secs.round() as i64;
            out.extend_from_slice(&self.fit_time(end).to_le_bytes());
            out.extend_from_slice(&self.fit_time(i64::from(lap.start)).to_le_bytes());
            out.extend_from_slice(&scaled_u32(Some(lap.elapsed_secs * 1000.0)).to_le_bytes());
            out.extend_from_slice(&scaled_u32(lap.timer_secs.map(|v| v * 1000.0)).to_le_bytes());
            out.extend_from_slice(&scaled_u32(lap.distance.map(|v| v * 100.0)).to_le_bytes());
            out.extend_from_slice(&scaled_u16(lap.avg_speed.map(|v| v * 1000.0)).to_le_bytes());
            out.push(lap.avg_heart_rate.unwrap_or(INVALID_UINT8));
            out.extend_from_slice(&lap.avg_power.unwrap_or(INVALID_UINT16).to_le_bytes());
            out.extend_from_slice(&lap.max_power.unwrap_or(INVALID_UINT16).to_le_bytes());
        }
    }

    fn write_session(&self, out: &mut Vec<u8>) {
        self.write_session_message(out, true, self.sport, self.sub_sport, &self.totals);
        for leg in &self.legs {
            self.write_session_message(out, false, leg.sport, leg.sub_sport, &leg.totals);
        }
    }

    fn write_session_message(
        &self,
        out: &mut Vec<u8>,
        define: bool,
        sport: u8,
        sub_sport: u8,
        t: &SessionTotals,
    ) {
        let end = self.samples.last().map_or(0, |s| i64::from(s.at));
        if define {
            definition(
                out,
                1,
                18,
                &[
                    (253, 4, BASE_UINT32),
                    (2, 4, BASE_UINT32),
                    (5, 1, BASE_ENUM),
                    (6, 1, BASE_ENUM),
                    (7, 4, BASE_UINT32),
                    (8, 4, BASE_UINT32),
                    (9, 4, BASE_UINT32),
                    (11, 2, BASE_UINT16),
                    (14, 2, BASE_UINT16),
                    (15, 2, BASE_UINT16),
                    (16, 1, BASE_UINT8),
                    (17, 1, BASE_UINT8),
                    (18, 1, BASE_UINT8),
                    (19, 1, BASE_UINT8),
                    (20, 2, BASE_UINT16),
                    (21, 2, BASE_UINT16),
                    (22, 2, BASE_UINT16),
                    (57, 1, BASE_SINT8),
                ],
            );
        }
        out.push(1);
        out.extend_from_slice(&self.fit_time(end).to_le_bytes());
        out.extend_from_slice(&self.fit_time(0).to_le_bytes());
        out.push(sport);
        out.push(sub_sport);
        out.extend_from_slice(&scaled_u32(t.elapsed_secs.map(|v| v * 1000.0)).to_le_bytes());
        out.extend_from_slice(&scaled_u32(t.timer_secs.map(|v| v * 1000.0)).to_le_bytes());
        out.extend_from_slice(&scaled_u32(t.distance.map(|v| v * 100.0)).to_le_bytes());
        out.extend_from_slice(&t.calories.unwrap_or(INVALID_UINT16).to_le_bytes());
        out.extend_from_slice(&scaled_u16(t.avg_speed.map(|v| v * 1000.0)).to_le_bytes());
        out.extend_from_slice(&scaled_u16(t.max_speed.map(|v| v * 1000.0)).to_le_bytes());
        out.push(t.avg_heart_rate.unwrap_or(INVALID_UINT8));
        out.push(t.max_heart_rate.unwrap_or(INVALID_UINT8));
        out.push(t.avg_cadence.unwrap_or(INVALID_UINT8));
        out.push(t.max_cadence.unwrap_or(INVALID_UINT8));
        out.extend_from_slice(&t.avg_power.unwrap_or(INVALID_UINT16).to_le_bytes());
        out.extend_from_slice(&t.max_power.unwrap_or(INVALID_UINT16).to_le_bytes());
        out.extend_from_slice(&t.ascent.unwrap_or(INVALID_UINT16).to_le_bytes());
        out.push(scaled_i8(t.avg_temperature));
    }

    fn write_activity(&self, out: &mut Vec<u8>) {
        definition(
            out,
            2,
            34,
            &[
                (253, 4, BASE_UINT32),
                (5, 4, BASE_UINT32),
                (1, 2, BASE_UINT16),
            ],
        );
        let end = self.samples.last().map_or(0, |s| i64::from(s.at));
        out.push(2);
        out.extend_from_slice(&self.fit_time(end).to_le_bytes());
        out.extend_from_slice(&self.fit_time(end + self.utc_offset_secs).to_le_bytes());
        out.extend_from_slice(&1u16.to_le_bytes());
    }
}

fn semicircles(degrees: f64) -> i32 {
    (degrees * (2_147_483_648.0 / 180.0)).round() as i32
}

fn scaled_u16(value: Option<f64>) -> u16 {
    value.map_or(INVALID_UINT16, |v| v.round().clamp(0.0, 65_534.0) as u16)
}

fn scaled_i8(value: Option<f64>) -> u8 {
    value.map_or(INVALID_SINT8, |v| {
        v.round().clamp(-127.0, 126.0) as i8 as u8
    })
}

fn scaled_u32(value: Option<f64>) -> u32 {
    value.map_or(INVALID_UINT32, |v| {
        v.round().clamp(0.0, f64::from(u32::MAX - 1)) as u32
    })
}

/// The profile's Sport number the tests use.
pub(crate) const SPORT_CYCLING: u8 = 2;
/// The profile's SubSport numbers the tests use.
pub(crate) const SUB_SPORT_GENERIC: u8 = 0;
pub(crate) const SUB_SPORT_INDOOR_CYCLING: u8 = 6;

/// The outdoor ride of [`outdoor_ride`] with its laps set, as FIT bytes. Each
/// lap is given as its start and elapsed seconds, its timer one second short
/// of the elapsed time and its distance six metres a second.
pub(crate) fn outdoor_ride_with_laps(laps: &[(u32, f64)]) -> Vec<u8> {
    let mut ride = outdoor_ride();
    ride.laps = laps
        .iter()
        .map(|&(start, elapsed_secs)| Lap {
            start,
            elapsed_secs,
            timer_secs: Some(elapsed_secs - 1.0),
            distance: Some(elapsed_secs * 6.0),
            avg_heart_rate: Some(130),
            avg_power: Some(210),
            ..Default::default()
        })
        .collect();
    ride.to_fit()
}

/// A 30 s outdoor ride at 1 Hz with every sensor, starting at 2026-03-14
/// 07:00:00 UTC, which is 09:00:00 on the wall clock of a zone two hours ahead.
pub(crate) fn outdoor_ride() -> Activity {
    let samples = (0..30u32)
        .map(|i| Sample {
            at: i,
            position: Some((46.5 + f64::from(i) * 0.0001, 7.25 + f64::from(i) * 0.00005)),
            altitude: Some(500.0 + f64::from(i) * 0.5),
            heart_rate: Some(120 + i as u8),
            cadence: Some(80 + (i % 5) as u8),
            distance: Some(f64::from(i) * 6.0),
            speed: Some(6.0),
            power: Some(200 + i as u16),
            temperature: None,
        })
        .collect();
    Activity {
        start_unix: 1_773_471_600,
        utc_offset_secs: 7_200,
        sport: SPORT_CYCLING,
        sub_sport: SUB_SPORT_GENERIC,
        samples,
        device: None,
        serial: None,
        time_created: None,
        legs: Vec::new(),
        thresholds: None,
        laps: Vec::new(),
        developer_field: None,
        totals: SessionTotals {
            elapsed_secs: Some(30.0),
            timer_secs: Some(28.0),
            distance: Some(174.0),
            ascent: Some(15),
            avg_speed: Some(6.2),
            max_speed: Some(6.5),
            avg_heart_rate: Some(135),
            max_heart_rate: Some(149),
            avg_cadence: Some(82),
            max_cadence: Some(84),
            avg_power: Some(214),
            max_power: Some(229),
            calories: Some(11),
            avg_temperature: None,
        },
    }
}

/// The same ride on a trainer: no positions, no altitude.
pub(crate) fn indoor_ride() -> Activity {
    let mut ride = outdoor_ride();
    ride.sub_sport = SUB_SPORT_INDOOR_CYCLING;
    for sample in &mut ride.samples {
        sample.position = None;
        sample.altitude = None;
    }
    ride.totals.ascent = None;
    ride
}

/// A small seeded generator, so a file is a function of its seed.
pub(crate) struct Seeded(u64);

impl Seeded {
    pub(crate) fn new(seed: u64) -> Self {
        Self(seed)
    }

    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    /// A number in `0..bound`.
    pub(crate) fn below(&mut self, bound: u64) -> u64 {
        self.next() % bound
    }

    pub(crate) fn chance(&mut self, one_in: u64) -> bool {
        self.below(one_in) == 0
    }
}

/// How a sensor's reading is missing from a generated second.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum PowerReading {
    Watts(u16),
    Zero,
    Missing,
}

/// A ride or run drawn from a seed, with what the generator wrote kept beside
/// the file so a reader's output can be compared with it.
pub(crate) struct Generated {
    pub activity: Activity,
    pub power: Vec<PowerReading>,
    /// The developer field's value per sample, when the file has one.
    pub developer: Option<Vec<u8>>,
    /// The seconds after the start of each record, with gaps between some.
    pub times: Vec<u32>,
}

/// An activity varied the way devices vary: a developer field or none, power
/// that reads watts, zero or nothing, and records that skip seconds.
pub(crate) fn generated(seed: u64) -> Generated {
    let mut rng = Seeded::new(seed);
    let count = 12 + rng.below(40) as usize;
    let with_developer = rng.chance(2);
    let zero_heavy = rng.chance(2);
    let mut at = 0u32;
    let mut times = Vec::new();
    let mut power = Vec::new();
    let mut samples = Vec::new();
    for i in 0..count {
        at += if rng.chance(6) {
            2 + rng.below(30) as u32
        } else {
            1
        };
        let reading = match rng.below(if zero_heavy { 3 } else { 8 }) {
            0 => PowerReading::Zero,
            1 if !zero_heavy => PowerReading::Missing,
            _ => PowerReading::Watts(1 + rng.below(600) as u16),
        };
        times.push(at);
        power.push(reading);
        samples.push(Sample {
            at,
            heart_rate: Some(90 + (i % 60) as u8),
            cadence: Some(60 + rng.below(40) as u8),
            distance: Some(f64::from(at) * 3.0),
            speed: Some(3.0),
            power: match reading {
                PowerReading::Watts(w) => Some(w),
                PowerReading::Zero => Some(0),
                PowerReading::Missing => None,
            },
            ..Sample::default()
        });
    }
    let developer = with_developer.then(|| (0..count).map(|_| rng.below(250) as u8).collect());
    let mut activity = outdoor_ride();
    activity.samples = samples;
    activity.totals = SessionTotals {
        elapsed_secs: Some(f64::from(at)),
        timer_secs: Some(f64::from(at)),
        ..SessionTotals::default()
    };
    activity.developer_field = developer.clone().map(|values| DeveloperField {
        name: "generated_field".to_string(),
        values,
    });
    Generated {
        activity,
        power,
        developer,
        times,
    }
}

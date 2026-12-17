//! Activities, one activity and Fitness drawn by a native toolkit from the demo phone's answers.
//!
//! The link thread, the asks and the figures are the terminal dashboard's files, included by path
//! and unchanged, which shows what a second front end can share without the terminal library.
//!
//! Usage: native-probe <answers.json> <activities|activity|fitness> [mark url]

#[allow(dead_code)]
mod dash;
#[allow(dead_code)]
#[path = "../../../../modules/veloqrs/rust/veloq-cli/src/link.rs"]
mod link;

use std::collections::HashMap;
use std::io::Write;
use std::time::Duration;

use dash::asks::PAGE;
use dash::figures::{Read, Units, clock, count, floats64, hours, short_day, titled, with_unit};
use dash::link::{Dial, Keeper, Line as Wire, News, Order, Pace, Wanted};
use eframe::egui::{self, Color32, RichText, ScrollArea, Sense, Stroke, pos2, vec2};
use egui_plot::{Bar, BarChart, Legend, Line, Plot, PlotPoints};
use serde_json::{Value, json};
use veloq_link::client::Error;

/// The demo phone: answers each ask from the file.
#[derive(Clone)]
struct Demo(std::sync::Arc<Value>);

impl Wire for Demo {
    fn ask(&mut self, method: &str, params: &Value, _: Duration) -> Result<Value, Error> {
        let script = &self.0;
        if method == "feed.page" {
            let (offset, limit) = (params["offset"].as_u64().unwrap_or(0) as usize, PAGE);
            let needle = params["needle"].as_str().unwrap_or_default().to_lowercase();
            let family = params["sportFamilies"][0].as_str().unwrap_or_default();
            let rows: Vec<&Value> = script["windowed"]["feed"]
                .rows("entries")
                .iter()
                .filter(|e| family.is_empty() || e.word("family") == family)
                .filter(|e| e.word("name").to_lowercase().contains(&needle))
                .collect();
            let cards: Vec<Value> = rows
                .iter()
                .skip(offset)
                .take(limit)
                .map(|e| e["card"].clone())
                .collect();
            let previews: Vec<Value> = rows
                .iter()
                .skip(offset)
                .take(limit)
                .map(|e| e["preview"].clone())
                .collect();
            return Ok(
                json!({ "cards": cards, "previews": previews, "matchedCount": rows.len(), "hasMore": offset + limit < rows.len() }),
            );
        }
        let id = params["activityId"].as_str().unwrap_or_default();
        let one = &script["byActivity"][method][id];
        Ok(if one.is_null() {
            script["results"][method].clone()
        } else {
            one.clone()
        })
    }

    fn serve(&mut self, wait: Duration) -> Result<(), Error> {
        std::thread::sleep(wait);
        Ok(())
    }
}

impl Dial for Demo {
    type Line = Self;
    fn dial(&mut self) -> Result<Self, Error> {
        Ok(self.clone())
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Screen {
    Activities,
    Activity,
    Fitness,
}

struct Window {
    keeper: Keeper,
    held: HashMap<String, Value>,
    asked: Vec<String>,
    wanted: Vec<Wanted>,
    serial: u64,
    screen: Screen,
    shown: String,
    family: String,
    needle: String,
    mark: Option<String>,
    frames: u8,
}

const SCALE: f64 = 1e6;
const FAMILIES: [&str; 6] = ["", "ride", "run", "water", "strength", "other"];
const STREAMS: [(&str, &str, Color32); 5] = [
    ("Altitude", "altitude", Color32::from_rgb(130, 130, 140)),
    ("Heart rate", "heartrate", Color32::from_rgb(220, 70, 70)),
    ("Power", "watts", Color32::from_rgb(150, 90, 210)),
    ("Speed", "velocitySmooth", Color32::from_rgb(40, 130, 210)),
    ("Cadence", "cadence", Color32::from_rgb(230, 140, 40)),
];

impl Window {
    fn want(&mut self, key: &str, method: &'static str, params: Value) {
        if self.held.contains_key(key) || self.asked.iter().any(|k| k == key) {
            return;
        }
        self.serial += 1;
        self.asked.push(key.to_owned());
        self.wanted.push(Wanted {
            key: key.to_owned(),
            serial: self.serial,
            method,
            params,
        });
        // An order replaces the one before it, so each names every read not yet answered.
        self.keeper.order(Order::Want(self.wanted.clone()));
    }

    fn at(&self, key: &str) -> &Value {
        self.held.get(key).unwrap_or(&Value::Null)
    }

    fn activities(&mut self, ui: &mut egui::Ui) {
        ui.horizontal(|ui| {
            for family in FAMILIES {
                let name = if family.is_empty() {
                    "All".to_owned()
                } else {
                    titled(family)
                };
                if ui.selectable_label(self.family == family, name).clicked() {
                    self.family = family.to_owned();
                }
            }
            ui.add(egui::TextEdit::singleline(&mut self.needle).hint_text("Search"));
        });
        let key = format!("feed:{}:{}", self.family, self.needle);
        let families: Vec<&str> = if self.family.is_empty() {
            vec![]
        } else {
            vec![&self.family]
        };
        let params =
            json!({ "offset": 0, "limit": PAGE, "needle": self.needle, "sportFamilies": families });
        self.want(&key, "feed.page", params);
        let page = self.at(&key);
        ui.label(format!("{} activities", count(page.num("matchedCount"))));
        let mut open = None;
        let (cards, previews) = (page.rows("cards"), page.rows("previews"));
        ScrollArea::vertical()
            .auto_shrink(false)
            .show_rows(ui, 44.0, cards.len(), |ui, rows| {
                for at in rows {
                    let card = &cards[at];
                    ui.horizontal(|ui| {
                        let (area, _) = ui.allocate_exact_size(vec2(64.0, 44.0), Sense::hover());
                        track(ui, area, &coords(previews[at].word("encodedCoords")));
                        for (text, width) in [
                            (short_day(card.word("startDateLocal")), 60.0),
                            (card.word("name").to_owned(), 260.0),
                            (card.word("sportType").to_owned(), 110.0),
                            (Units::Metric.distance(card.num("distance")), 80.0),
                            (hours(card.num("movingTime")), 70.0),
                            (Units::Metric.climb(card.num("elevationGain")), 70.0),
                            (with_unit(card.num("avgHr"), "bpm"), 70.0),
                            (count(card.num("trainingLoad")), 40.0),
                        ] {
                            if ui
                                .add_sized(
                                    [width, 40.0],
                                    egui::Label::new(text).truncate().sense(Sense::click()),
                                )
                                .clicked()
                            {
                                open = Some(card.word("id").to_owned());
                            }
                        }
                    });
                }
            });
        if let Some(id) = open {
            self.shown = id;
            self.screen = Screen::Activity;
        }
    }

    fn activity(&mut self, ui: &mut egui::Ui) {
        let id = self.shown.clone();
        for method in [
            "activity.record",
            "activity.streams",
            "activity.intervals",
            "activity.sections",
            "activity.preview",
        ] {
            self.want(
                &format!("{method}:{id}"),
                method,
                json!({ "activityId": id }),
            );
        }
        let at = |method: &str| self.at(&format!("{method}:{id}"));
        let record = &at("activity.record")["record"];
        ui.heading(record.word("name"));
        ui.horizontal_wrapped(|ui| {
            for (name, text) in [
                ("Distance", Units::Metric.distance(record.num("distance"))),
                ("Time", hours(record.num("movingTime"))),
                ("Climb", Units::Metric.climb(record.num("elevationGain"))),
                ("Heart rate", with_unit(record.num("avgHr"), "bpm")),
                ("Power", with_unit(record.num("avgPower"), "W")),
                ("Load", count(record.num("trainingLoad"))),
                ("Energy", with_unit(record.num("calories"), "kcal")),
            ] {
                ui.vertical(|ui| {
                    ui.small(name);
                    ui.label(RichText::new(text).strong().size(18.0));
                });
                ui.add_space(16.0);
            }
        });
        let streams = at("activity.streams");
        let times = floats64(streams.word("time"));
        ScrollArea::vertical().auto_shrink(false).show(ui, |ui| {
            let (area, _) =
                ui.allocate_exact_size(vec2(ui.available_width(), 220.0), Sense::hover());
            track(ui, area, &coords(streams.word("latlng")));
            for (title, member, colour) in STREAMS {
                let points: Vec<[f64; 2]> = times
                    .iter()
                    .zip(floats64(streams.word(member)))
                    .filter_map(|(x, y)| Some([(*x)? / 60.0, y?]))
                    .collect();
                ui.small(title);
                Plot::new(member)
                    .height(90.0)
                    .link_axis(egui::Id::new("time"), [true, false])
                    .link_cursor(egui::Id::new("time"), [true, false])
                    .allow_scroll(false)
                    .show(ui, |plot| {
                        plot.line(Line::new(title, PlotPoints::from(points)).color(colour))
                    });
            }
            ui.heading("Laps");
            egui::Grid::new("laps")
                .striped(true)
                .num_columns(6)
                .show(ui, |ui| {
                    for lap in at("activity.intervals")["intervals"].rows("intervals") {
                        ui.label(titled(lap.word("kind")));
                        ui.label(clock(lap.num("movingTime")));
                        ui.label(Units::Metric.distance(lap.num("distance")));
                        ui.label(with_unit(lap.num("averageWatts"), "W"));
                        ui.label(with_unit(lap.num("averageHeartrate"), "bpm"));
                        ui.label(
                            Units::Metric
                                .speed_text(record.word("sportType"), lap.num("averageSpeed")),
                        );
                        ui.end_row();
                    }
                });
            ui.heading("Sections");
            for section in at("activity.sections").rows("sections") {
                ui.label(format!(
                    "{}  {}",
                    section.word("name"),
                    Units::Metric.length(section.num("distanceMeters"))
                ));
            }
        });
    }

    fn fitness(&mut self, ui: &mut egui::Ui) {
        self.want("wellness", "fitness.wellness", json!({}));
        self.want("screen", "fitness.screen", json!({}));
        let (wellness, screen) = (self.at("wellness"), self.at("screen"));
        let days = wellness.rows("days");
        let series = |name: &str| -> Vec<[f64; 2]> {
            days.iter()
                .enumerate()
                .filter_map(|(x, day)| Some([x as f64, day.num(name)?]))
                .collect()
        };
        ScrollArea::vertical().auto_shrink(false).show(ui, |ui| {
            ui.horizontal(|ui| {
                for (name, member) in [
                    ("Fitness", "fitnessText"),
                    ("Fatigue", "fatigueText"),
                    ("Form", "formText"),
                ] {
                    let text = wellness
                        .rows(member)
                        .last()
                        .and_then(Value::as_str)
                        .unwrap_or("–");
                    ui.vertical(|ui| {
                        ui.small(name);
                        ui.label(RichText::new(text).strong().size(22.0));
                    });
                    ui.add_space(24.0);
                }
            });
            let chart = |ui: &mut egui::Ui, title: &str, names: &[(&str, &str)], height: f32| {
                ui.label(title);
                Plot::new(title)
                    .height(height)
                    .legend(Legend::default())
                    .link_axis(egui::Id::new("days"), [true, false])
                    .link_cursor(egui::Id::new("days"), [true, false])
                    .allow_scroll(false)
                    .show(ui, |plot| {
                        for (name, member) in names {
                            plot.line(Line::new(*name, PlotPoints::from(series(member))));
                        }
                    });
            };
            chart(
                ui,
                "Fitness and fatigue",
                &[("Fitness", "ctl"), ("Fatigue", "atl")],
                240.0,
            );
            let form: Vec<[f64; 2]> = wellness
                .nums("form")
                .iter()
                .enumerate()
                .filter_map(|(x, y)| Some([x as f64, (*y)?]))
                .collect();
            ui.label("Form");
            Plot::new("form")
                .height(120.0)
                .link_axis(egui::Id::new("days"), [true, false])
                .allow_scroll(false)
                .show(ui, |plot| {
                    plot.line(Line::new("Form", PlotPoints::from(form)))
                });
            chart(
                ui,
                "Heart rate variability and resting heart rate",
                &[("HRV", "hrv"), ("Resting", "restingHr")],
                140.0,
            );
            chart(ui, "Weight", &[("Weight", "weight")], 100.0);
            ui.label("Weekly hours");
            let weeks: Vec<Bar> = screen
                .rows("weeklyHours")
                .iter()
                .enumerate()
                .map(|(x, week)| {
                    Bar::new(
                        x as f64,
                        week.rows("hours")
                            .iter()
                            .filter_map(|h| h.num("hours"))
                            .sum(),
                    )
                })
                .collect();
            Plot::new("weeks")
                .height(140.0)
                .allow_scroll(false)
                .show(ui, |plot| plot.bar_chart(BarChart::new("Hours", weeks)));
        });
    }

    fn drawn(&self) -> bool {
        let has = |name: &str| self.held.contains_key(name);
        match self.screen {
            Screen::Activities => self.held.keys().any(|k| k.starts_with("feed:")),
            Screen::Activity => ["record", "streams", "intervals", "sections"]
                .iter()
                .all(|m| has(&format!("activity.{m}:{}", self.shown))),
            Screen::Fitness => has("wellness") && has("screen"),
        }
    }
}

/// The points of a packed track, as the app's own reader takes them: a count, a mode, then each
/// point's step in latitude and longitude. Nothing for a track that carries elevation.
fn coords(text: &str) -> Vec<[f64; 2]> {
    use base64::Engine as _;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(text)
        .unwrap_or_default();
    let mut rest = bytes.iter().copied();
    let mut varint = || -> Option<i64> {
        let (mut value, mut shift) = (0_i64, 0);
        loop {
            let byte = rest.next()?;
            value |= i64::from(byte & 0x7f) << shift;
            if byte < 0x80 {
                return Some(value);
            }
            shift += 7;
        }
    };
    let (Some(count), Some(0)) = (varint(), varint()) else {
        return vec![];
    };
    let mut at = [0_i64; 2];
    (0..count)
        .map_while(|_| {
            for axis in &mut at {
                let step = varint()?;
                *axis += (step >> 1) ^ -(step & 1);
            }
            Some(at.map(|axis| axis as f64 / SCALE))
        })
        .collect()
}

/// A track as a line in `area`, with no map under it.
fn track(ui: &egui::Ui, area: egui::Rect, at: &[[f64; 2]]) {
    let range = |i: usize| {
        at.iter()
            .fold((f64::MAX, f64::MIN), |(l, h), p| (l.min(p[i]), h.max(p[i])))
    };
    if at.len() < 2 {
        return;
    }
    let ((south, north), (west, east)) = (range(0), range(1));
    let scale = (f64::from(area.width()) / (east - west))
        .min(f64::from(area.height()) / (north - south))
        * 0.9;
    let points = at
        .iter()
        .map(|[lat, lng]| {
            pos2(
                area.center().x + ((lng - (west + east) / 2.0) * scale) as f32,
                area.center().y - ((lat - (south + north) / 2.0) * scale) as f32,
            )
        })
        .collect();
    ui.painter().add(egui::Shape::line(
        points,
        Stroke::new(1.5, Color32::from_rgb(20, 150, 140)),
    ));
}

impl eframe::App for Window {
    fn ui(&mut self, ui: &mut egui::Ui, _: &mut eframe::Frame) {
        while let Some(news) = self.keeper.news(Duration::ZERO) {
            if let News::Answer { key, answer, .. } = news {
                self.wanted.retain(|want| want.key != key);
                self.held.insert(key, answer.unwrap_or(Value::Null));
            }
        }
        egui::Panel::left("nav").show(ui, |ui| {
            ui.selectable_value(&mut self.screen, Screen::Activities, "Activities");
            ui.selectable_value(&mut self.screen, Screen::Fitness, "Fitness");
        });
        egui::CentralPanel::default().show(ui, |ui| match self.screen {
            Screen::Activities => self.activities(ui),
            Screen::Activity => self.activity(ui),
            Screen::Fitness => self.fitness(ui),
        });
        if !self.drawn() {
            ui.ctx().request_repaint_after(Duration::from_millis(5));
        } else if self.mark.is_some() {
            // The frames after the answers landed, as the page's mark counts them.
            self.frames += 1;
            if self.frames > 2
                && let Some(url) = self.mark.take()
            {
                tell(&url);
            }
            ui.ctx().request_repaint();
        }
    }
}

/// Posts to the measuring server, `host:port/path`.
fn tell(url: &str) {
    let (host, path) = url.split_once('/').expect("host/path");
    let mut stream = std::net::TcpStream::connect(host).expect("the measuring server");
    write!(
        stream,
        "POST /{path} HTTP/1.1\r\nHost: {host}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    )
    .expect("post");
    let _ = std::io::Read::read(&mut stream, &mut [0; 64]);
}

fn main() -> eframe::Result {
    let args: Vec<String> = std::env::args().collect();
    let script: Value =
        serde_json::from_slice(&std::fs::read(&args[1]).expect("answers")).expect("JSON");
    let shown = script.word("shown").to_owned();
    let screen = match args[2].as_str() {
        "activity" => Screen::Activity,
        "fitness" => Screen::Fitness,
        _ => Screen::Activities,
    };
    let keeper = Keeper::start(Demo(std::sync::Arc::new(script)), Pace::default());
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default().with_inner_size([1280.0, 800.0]),
        ..Default::default()
    };
    let window = Window {
        keeper,
        held: HashMap::new(),
        asked: vec![],
        wanted: vec![],
        serial: 0,
        screen,
        shown,
        family: String::new(),
        needle: String::new(),
        mark: args.get(3).cloned(),
        frames: 0,
    };
    eframe::run_native("Probe", options, Box::new(|_| Ok(Box::new(window))))
}

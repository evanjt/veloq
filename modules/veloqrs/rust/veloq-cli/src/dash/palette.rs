//! The dashboard's colours, by what they mean, taken from the app's colour
//! tokens. A colour never carries a meaning alone: a line has its name, a zone
//! its own, a change its sign and the open row its filled or reversed cells.

use ratatui::style::{Color, Modifier, Style};

/// What a colour stands for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Hue {
    Fitness,
    Fatigue,
    Form,
    HeartRate,
    Power,
    Cadence,
    Elevation,
    Speed,
    /// A training zone, the first being zero.
    Zone(usize),
    Ride,
    Winter,
    Run,
    Water,
    Foot,
    Strength,
    Other,
    /// The line or bar at this place of several.
    Series(usize),
    Up,
    Down,
    Warning,
    /// Titles and what is opened by a click.
    Accent,
}

/// The hues [`Hue::Series`] turns through.
const SERIES: [Hue; 8] = [
    Hue::Fitness,
    Hue::Power,
    Hue::Form,
    Hue::Cadence,
    Hue::HeartRate,
    Hue::Speed,
    Hue::Run,
    Hue::Strength,
];

/// The sport families by what their names hold.
const FAMILIES: [(&str, Hue); 14] = [
    ("ski", Hue::Winter),
    ("snow", Hue::Winter),
    ("winter", Hue::Winter),
    ("ride", Hue::Ride),
    ("cycl", Hue::Ride),
    ("run", Hue::Run),
    ("swim", Hue::Water),
    ("water", Hue::Water),
    ("row", Hue::Water),
    ("walk", Hue::Foot),
    ("hike", Hue::Foot),
    ("foot", Hue::Foot),
    ("weight", Hue::Strength),
    ("strength", Hue::Strength),
];

impl Hue {
    /// The family colour of a sport type or family name.
    #[must_use]
    pub fn sport(name: &str) -> Self {
        let name = name.to_lowercase();
        FAMILIES
            .iter()
            .find(|(part, _)| name.contains(part))
            .map_or(Self::Other, |(_, hue)| *hue)
    }

    /// The app's colour on a dark ground, on a light one, and the nearest of
    /// the sixteen a plain terminal names.
    fn values(self) -> (u32, u32, Color) {
        match self {
            Self::Fitness | Self::Accent => (0x66b0ff, 0x3688ec, Color::LightBlue),
            Self::Fatigue => (0xa83cd0, 0x781ca0, Color::Magenta),
            Self::Form => (0x66bb6a, 0x1b5e20, Color::Green),
            Self::HeartRate => (0xd2385a, 0xa7023b, Color::Red),
            Self::Power => (0xd37e03, 0xbd7211, Color::Yellow),
            Self::Cadence => (0x9359d9, 0x773bba, Color::LightMagenta),
            Self::Elevation => (0x8a93a1, 0x646d7a, Color::Gray),
            Self::Speed => (0x15a5c1, 0x159cb6, Color::Cyan),
            Self::Zone(zone) => [
                (0x009e80, 0x009e80, Color::Cyan),
                (0x009e00, 0x009e00, Color::Green),
                (0xffcb0e, 0xab8809, Color::Yellow),
                (0xff7f0e, 0xdb6d0c, Color::LightRed),
                (0xdd0447, 0xdd0447, Color::Red),
                (0x8a5ce6, 0x6633cc, Color::Magenta),
                (0xb0b0b0, 0x1a1a1a, Color::Gray),
            ][zone.min(6)],
            Self::Ride => (0xaf86fc, 0x8450d9, Color::Magenta),
            Self::Winter => (0x29d6e3, 0x028a9b, Color::Cyan),
            Self::Run => (0xd5683b, 0xc75835, Color::LightRed),
            Self::Water => (0x0589e9, 0x0386fa, Color::Blue),
            Self::Foot => (0x69ba0f, 0x34a409, Color::Green),
            Self::Strength => (0xe554ab, 0xd34cae, Color::LightMagenta),
            Self::Other => (0x8a93a1, 0x646d7a, Color::Gray),
            Self::Series(at) => SERIES[at % SERIES.len()].values(),
            Self::Up => (0x4ade80, 0x166534, Color::Green),
            Self::Down => (0xf87171, 0xb91c1c, Color::Red),
            Self::Warning => (0xfbbf24, 0x92400e, Color::Yellow),
        }
    }
}

/// How many colours the terminal draws.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Depth {
    Full,
    Sixteen,
    None,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Palette {
    depth: Depth,
    light: bool,
}

impl Default for Palette {
    fn default() -> Self {
        Self::new(Depth::Full, false)
    }
}

impl Palette {
    #[must_use]
    pub const fn new(depth: Depth, light: bool) -> Self {
        Self { depth, light }
    }

    /// What the terminal's variables ask for: no colour under `NO_COLOR`, the
    /// app's colours where `COLORTERM` says they can be drawn and else sixteen,
    /// and the light set where `COLORFGBG` names a light ground.
    pub fn from_env(var: impl Fn(&str) -> Option<String>) -> Self {
        let depth = if var("NO_COLOR").is_some_and(|value| !value.is_empty()) {
            Depth::None
        } else if var("COLORTERM").is_some_and(|value| value == "truecolor" || value == "24bit") {
            Depth::Full
        } else {
            Depth::Sixteen
        };
        let light = var("COLORFGBG")
            .is_some_and(|value| matches!(value.rsplit(';').next(), Some("7" | "15")));
        Self::new(depth, light)
    }

    #[must_use]
    pub fn plain(self) -> bool {
        self.depth == Depth::None
    }

    #[must_use]
    pub fn of(self, hue: Hue) -> Color {
        let (dark, light, named) = hue.values();
        match self.depth {
            Depth::Full => {
                let [_, red, green, blue] = if self.light { light } else { dark }.to_be_bytes();
                Color::Rgb(red, green, blue)
            }
            Depth::Sixteen => named,
            Depth::None => Color::Reset,
        }
    }

    /// Whether a colour can be faded, which takes 24-bit colour.
    #[must_use]
    pub fn fades(self) -> bool {
        self.depth == Depth::Full
    }

    /// `hue` faded into the ground, `share` of it left. The ground is taken to
    /// be near black, or near white on a light terminal. Without 24-bit colour
    /// it is the hue as it stands.
    #[must_use]
    pub fn shade(self, hue: Hue, share: f64) -> Color {
        let Color::Rgb(red, green, blue) = self.of(hue) else {
            return self.of(hue);
        };
        let ground = if self.light { 255.0 } else { 17.0 };
        let share = share.clamp(0.0, 1.0);
        let mix = |part: u8| (ground + (f64::from(part) - ground) * share).round() as u8;
        Color::Rgb(mix(red), mix(green), mix(blue))
    }

    #[must_use]
    pub fn fg(self, hue: Hue) -> Style {
        Style::new().fg(self.of(hue))
    }

    /// The open row and the open tab: filled, or reversed with no colour.
    #[must_use]
    pub fn chosen(self) -> Style {
        let bold = Style::new().add_modifier(Modifier::BOLD);
        let fill = match self.depth {
            Depth::Full => Color::Rgb(0x25, 0x53, 0x80),
            Depth::Sixteen => Color::Blue,
            Depth::None => return bold.add_modifier(Modifier::REVERSED),
        };
        bold.bg(fill).fg(if self.depth == Depth::Full {
            Color::Rgb(0xff, 0xff, 0xff)
        } else {
            Color::White
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn from(pairs: &[(&str, &str)]) -> Palette {
        Palette::from_env(|name| {
            pairs
                .iter()
                .find(|(held, _)| *held == name)
                .map(|(_, value)| (*value).to_owned())
        })
    }

    #[test]
    fn the_terminals_variables_pick_the_colours() {
        assert_eq!(from(&[]), Palette::new(Depth::Sixteen, false));
        assert_eq!(from(&[("COLORTERM", "truecolor")]), Palette::default());
        let both = [("NO_COLOR", "1"), ("COLORTERM", "truecolor")];
        assert_eq!(from(&both).of(Hue::Power), Color::Reset);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_empty_no_colour_is_not_asked_and_a_light_ground_takes_the_light_set() {
        assert!(!from(&[("NO_COLOR", "")]).plain());
        let light = from(&[("COLORTERM", "24bit"), ("COLORFGBG", "0;default;15")]);
        assert_eq!(light, Palette::new(Depth::Full, true));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_sport_takes_its_family() {
        assert_eq!(Hue::sport("VirtualRide"), Hue::Ride);
        assert_eq!(Hue::sport("NordicSki"), Hue::Winter);
        assert_eq!(Hue::sport("WeightTraining"), Hue::Strength);
        assert_eq!(Hue::sport("Tennis"), Hue::Other);
    }
}

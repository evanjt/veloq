//! Numbers the widget prints, written with the separators the app's locale
//! hands over, so a widget reads "72,5 kg" where the app does.

use super::super::*;

#[test]
fn format_duration_rounds_to_the_nearest_second() {
    for (seconds, expected) in [
        (125.6, "2:06"),
        (125.4, "2:05"),
        (59.5, "1:00"),
        (3599.6, "1:00:00"),
        (409.6, "6:50"),
    ] {
        assert_eq!(format_duration(seconds), expected, "{seconds}");
    }
}

//! The invitation as a QR code drawn in the terminal.

use qrcode::QrCode;
use qrcode::render::unicode::Dense1x2;

/// `text` as rows of block characters, two QR rows to a line, with the quiet
/// zone a scanner needs. Each line sets a white background and black text, so
/// the dark modules are dark whichever colours the terminal uses.
pub fn render(text: &str) -> Result<String, String> {
    let code = QrCode::new(text.as_bytes()).map_err(|error| error.to_string())?;
    let drawn = code.render::<Dense1x2>().build();
    Ok(drawn
        .lines()
        .map(|line| format!("\x1b[47;30m{line}\x1b[0m\n"))
        .collect())
}

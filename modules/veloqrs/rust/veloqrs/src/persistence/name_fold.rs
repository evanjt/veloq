//! The one fold every name search and name sort goes through.

/// `name` lowercased with Latin accents removed, so a search for "epalinges"
/// finds "Épalinges drag" and the Name sort places it among the E names.
pub(crate) fn fold_name(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    for c in name.chars().flat_map(char::to_lowercase) {
        match c {
            // Combining marks left by a decomposed accent, or by the dotted
            // capital I lowercasing to i plus a dot.
            '\u{300}'..='\u{36f}' => {}
            'à'..='å' | 'ā' | 'ă' | 'ą' => out.push('a'),
            'æ' => out.push_str("ae"),
            'ç' | 'ć' | 'č' => out.push('c'),
            'ď' | 'đ' => out.push('d'),
            'è'..='ë' | 'ē' | 'ė' | 'ę' | 'ě' => out.push('e'),
            'ğ' => out.push('g'),
            'ì'..='ï' | 'ī' | 'į' | 'ı' => out.push('i'),
            'ł' => out.push('l'),
            'ñ' | 'ń' | 'ň' => out.push('n'),
            'ò'..='ö' | 'ø' | 'ō' | 'ő' => out.push('o'),
            'œ' => out.push_str("oe"),
            'ř' => out.push('r'),
            'ś' | 'š' | 'ş' | 'ș' => out.push('s'),
            'ß' => out.push_str("ss"),
            'ť' | 'ţ' | 'ț' => out.push('t'),
            'ù'..='ü' | 'ū' | 'ů' | 'ű' | 'ų' => out.push('u'),
            'ý' | 'ÿ' => out.push('y'),
            'ź' | 'ż' | 'ž' => out.push('z'),
            other => out.push(other),
        }
    }
    out
}

/// The key a list orders a shown name by. A typed name orders by its fold and
/// comes first. A handle, the section or route word and a number that the
/// engine mints for an unnamed row, orders after every typed name by that
/// number, so "Section 9" precedes "Section 10". `handle` is the engine's own
/// reader of a handle, which returns its number or `None` for a typed name.
pub(crate) fn name_order(
    shown: &str,
    handle: impl Fn(&str) -> Option<u32>,
) -> (Option<u32>, String) {
    match handle(shown) {
        Some(number) => (Some(number), String::new()),
        None => (None, fold_name(shown)),
    }
}

#[cfg(test)]
mod tests {
    use super::fold_name;

    #[test]
    fn folds_accents_dotted_capitals_and_sharp_s() {
        assert_eq!(fold_name("Épalinges drag"), "epalinges drag");
        assert_eq!(fold_name("İzmir"), "izmir");
        assert_eq!(fold_name("Straße"), "strasse");
        assert_eq!(fold_name("Șoseaua Țării"), "soseaua tarii");
        assert_eq!(fold_name("Łódź Ørsted Åre"), "lodz orsted are");
    }

    #[test]
    fn leaves_plain_and_non_latin_text_alone() {
        assert_eq!(fold_name(""), "");
        assert_eq!(fold_name("Morning Ride 5k"), "morning ride 5k");
        assert_eq!(fold_name("Заезд"), "заезд");
    }

    #[test]
    fn decomposed_accents_fold_like_precomposed() {
        assert_eq!(fold_name("E\u{301}palinges"), "epalinges");
    }

    #[test]
    fn name_order_places_accented_names_among_their_letter() {
        let mut names = ["Zurich", "Șoseaua", "alpine", "Épalinges", "Östersund"];
        names.sort_by_key(|n| fold_name(n));
        assert_eq!(
            names,
            ["alpine", "Épalinges", "Östersund", "Șoseaua", "Zurich"]
        );
    }
}

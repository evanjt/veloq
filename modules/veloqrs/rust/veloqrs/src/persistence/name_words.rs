//! The words generated route and section names are built from.

use super::*;

/// Global storage for name translations, set from TypeScript.
pub(crate) static NAME_TRANSLATIONS: LazyLock<RwLock<NameTranslations>> =
    LazyLock::new(|| RwLock::new(NameTranslations::default()));

/// Get the current route word for name generation.
pub(super) fn get_route_word() -> String {
    NAME_TRANSLATIONS
        .read()
        .map(|t| t.route_word.clone())
        .unwrap_or_else(|_| "Route".to_string())
}

/// Get the current section word for name generation.
pub(super) fn get_section_word() -> String {
    NAME_TRANSLATIONS
        .read()
        .map(|t| t.section_word.clone())
        .unwrap_or_else(|_| "Section".to_string())
}

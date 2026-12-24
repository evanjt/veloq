//! What a linked device may do: the rights granted on the phone at pairing.
//!
//! The one owner of which scope a protocol method needs and of how a set of
//! scopes is spelled, in the invitation, in the library and on the phone's
//! screens. A device always holds `read`. `edit`, `import` and `delete` are
//! added only by the athlete.

/// One right a linked device may hold.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scope {
    /// Every read and the export of the library.
    Read,
    /// Renames, exclusions, settings and section edits.
    Edit,
    /// Bringing activity files in.
    Import,
    /// Removing a section, a strength workout or a label from every activity.
    Delete,
}

/// The right beside `import` that restoring a library export needs: the restore places the
/// settings and names the export carries over the phone's own.
pub const LIBRARY_RESTORE: Scope = Scope::Edit;

impl Scope {
    const ALL: [Scope; 4] = [Scope::Read, Scope::Edit, Scope::Import, Scope::Delete];

    /// The word the invitation, the library and the screens spell it by.
    pub fn word(self) -> &'static str {
        match self {
            Scope::Read => "read",
            Scope::Edit => "edit",
            Scope::Import => "import",
            Scope::Delete => "delete",
        }
    }

    fn bit(self) -> u8 {
        1 << self as u8
    }
}

/// A set of scopes. Always holds [`Scope::Read`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Scopes(u8);

impl Scopes {
    /// What a client holds when the athlete grants nothing more.
    pub const READ_ONLY: Scopes = Scopes(1 << Scope::Read as u8);

    /// What a linked browser could do before scopes existed.
    pub const LEGACY: Scopes = Scopes(0b1111);

    /// What a first-version invitation asks: every right but `delete`.
    pub const WITHOUT_DELETE: Scopes = Scopes(0b0111);

    /// The set the words name, with `read` added. None when a word is not a
    /// scope.
    pub fn parse<'a>(words: impl IntoIterator<Item = &'a str>) -> Option<Self> {
        let mut bits = Self::READ_ONLY.0;
        for word in words {
            let scope = Scope::ALL.into_iter().find(|scope| scope.word() == word)?;
            bits |= scope.bit();
        }
        Some(Scopes(bits))
    }

    /// The set a library column holds, none when it is unreadable.
    pub fn from_column(column: &str) -> Option<Self> {
        Self::parse(column.split(',').filter(|word| !word.is_empty()))
    }

    pub fn allows(self, scope: Scope) -> bool {
        self.0 & scope.bit() != 0
    }

    /// The words of the set, in the order `read`, `edit`, `import`, `delete`.
    pub fn words(self) -> Vec<&'static str> {
        Scope::ALL
            .into_iter()
            .filter(|scope| self.allows(*scope))
            .map(Scope::word)
            .collect()
    }

    /// The words of the set as owned strings, for a record that crosses the
    /// FFI.
    pub fn words_owned(self) -> Vec<String> {
        self.words().into_iter().map(str::to_owned).collect()
    }

    /// The library column's spelling of the set.
    pub fn column(self) -> String {
        self.words().join(",")
    }

    /// Whether `self` lacks a right that `before` held.
    pub fn narrows(self, before: Scopes) -> bool {
        before.0 & !self.0 != 0
    }

    /// What is held in both sets, which always includes `read`.
    pub fn narrowed_to(self, granted: Scopes) -> Scopes {
        Scopes(self.0 & granted.0 | Self::READ_ONLY.0)
    }
}

/// The scope a protocol method needs, as its row in the method table names
/// it. A method the table does not know needs only `read`, and is refused as
/// unknown further on.
pub fn required(method: &str) -> Scope {
    super::protocol::method(method).map_or(Scope::Read, |row| row.scope)
}

/// The reply to a browser the phone has not linked. Every gate and method that
/// refuses one answers this text.
pub const NOT_LINKED: &str = "not linked";

/// The reply that refuses `method` to a device that holds `held`, none when
/// it may have it. A device that is not linked holds nothing.
pub fn refusal(held: Option<Scopes>, method: &str) -> Option<String> {
    refusal_for(held, required(method))
}

/// The reply that refuses a method needing `needed` to a device that holds
/// `held`, none when it may have it.
pub fn refusal_for(held: Option<Scopes>, needed: Scope) -> Option<String> {
    let Some(held) = held else {
        return Some(NOT_LINKED.into());
    };
    (!held.allows(needed))
        .then(|| format!("not permitted: this device has no {} scope", needed.word()))
}

#[cfg(test)]
#[path = "tests/scope.rs"]
mod tests;

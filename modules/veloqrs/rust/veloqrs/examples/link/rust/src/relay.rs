//! How the offer reaches the phone and the answer comes back.

use std::time::Duration;

use veloq_link::client::Error;

/// The route setup takes. The phone and the client meet in `room`, the client
/// sends its offer and the phone's answer comes back. After the answer the two
/// talk directly, and the relay is not used again.
pub trait Relay {
    /// Send `offer` to the phone waiting in `room` and return its answer, or
    /// [`Error::TimedOut`] when no phone joins within `wait`.
    fn exchange(&mut self, room: &str, offer: &str, wait: Duration) -> Result<String, Error>;
}

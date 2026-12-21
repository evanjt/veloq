//! Scenario: every spawned job built its own `Transport`, and each one built a
//! fresh `reqwest::Client` with a pool of its own. The pool settings then did
//! nothing across jobs, because the pool was dropped with the transport, so
//! every on-demand fetch paid a TCP connect and a TLS handshake before the
//! request the screen was waiting on.
//!
//! Expected behaviour: transports built the same way share one client, so the
//! second one reuses the connection the first opened.
//!
//! A counting listener rather than a mock server: what is being asserted is how
//! many times the connection was made, which no request assertion can see.

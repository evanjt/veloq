//! Scenario: Linux gives a new thread the creating thread's `comm`, and rayon's
//! global pool is built lazily from an FFI call on the JavaScript thread. Every
//! worker then reports as `mqt_v_js` and a per-thread sampler cannot tell a pool
//! worker from the thread it is meant to be relieving.
//!
//! Expected behaviour: the pool carries its own names, and a worker spawned for a
//! long pass carries the name it was given.

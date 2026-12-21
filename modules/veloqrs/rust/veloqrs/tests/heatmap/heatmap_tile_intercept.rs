//! The map page's heatmap tiles, read the way the WebView's request
//! interceptor reads them.
//!
//! The tiles are PNGs a Rust pass wrote under `<dir>/<z>/<x>/<y>.png`. They
//! used to reach the page as base64 over the React Native bridge, measured at
//! 47.8 ms a tile against 6.6 ms intercepted, so the interceptor reads the file
//! itself. It runs on a background thread with no JavaScript context, and it
//! must not take the engine lock to do it.
//!
//! Run: `cargo test --test heatmap -p veloqrs -- heatmap_tile_intercept::`

<p align="center">
  <img src="site/static/icon.png" width="80" alt="Veloq">
</p>

<h1 align="center">Veloq</h1>

<p align="center">
  <strong>Open source mobile client for <a href="https://intervals.icu">intervals.icu</a></strong><br>
  Maps, charts and repeated routes, worked out on your phone.
</p>

<p align="center">
  <a href="https://apps.apple.com/us/app/veloq/id6757836732">
    <img src="site/static/badges/app-store.svg" alt="Download on the App Store" height="44">
  </a>
  &nbsp;
  <a href="https://play.google.com/store/apps/details?id=com.veloq.app">
    <img src="site/static/badges/google-play.png" alt="Get it on Google Play" height="44">
  </a>
</p>

<p align="center">
  <a href="https://veloq.fit">Website</a> •
  <a href="https://veloq.fit/privacy">Privacy</a> •
  <a href="https://github.com/evanjt/veloq/releases">Releases</a>
</p>

---

<!-- store-copy:readme-strip -->
<p align="center">
  <img src="site/static/screenshots/android/01-feed.png" width="16%" alt="Your intervals.icu activities">
  <img src="site/static/screenshots/android/02-map.png" width="16%" alt="All your activities on one map">
  <img src="site/static/screenshots/android/03-activity.png" width="16%" alt="Charts linked to the map">
  <img src="site/static/screenshots/android/04-section.png" width="16%" alt="See how you did, from the notification">
  <img src="site/static/screenshots/android/05-insights.png" width="16%" alt="What changed in your training">
  <img src="site/static/screenshots/android/06-fitness.png" width="16%" alt="Fitness, fatigue and form">
</p>
<!-- /store-copy:readme-strip -->

Veloq reads your training from intervals.icu and keeps a copy in a database on your phone. Maps,
charts, and the repeated routes and sections it finds are all worked out there, so the app opens
without a connection and no Veloq server holds your training data. You need an intervals.icu
account, or you can use the demo.

## Documentation

Every feature, setting and method is on the site: [veloq.fit/docs](https://veloq.fit/docs/).
Start with [what Veloq is](https://veloq.fit/docs/start-here/what-veloq-is/). Privacy is at
[veloq.fit/privacy](https://veloq.fit/privacy).

## The veloq command

The `veloq` command reaches the library on your phone from a computer. Each
[release](https://github.com/evanjt/veloq/releases) carries it built for Linux, macOS and Windows.
The [command line pages](https://veloq.fit/docs/command-line/) cover it.

## Build from source

You need Node (the version in `.nvmrc`), Rust (from `rust-toolchain.toml`, rustup picks it up),
Java 17 and the Android SDK for Android, and a Mac with Xcode for iOS.

`android/` and `ios/` are generated from the Expo config and are not tracked, so generate them
first:

```bash
git clone --recurse-submodules https://github.com/evanjt/veloq
cd veloq
npm install
CI=1 npx expo prebuild --platform android --no-install
npx expo prebuild --platform ios --no-install   # macOS only
```

Rust needs the targets for the platform you build:

```bash
# Android
cargo install cargo-ndk
rustup target add aarch64-linux-android x86_64-linux-android   # and set JAVA_HOME

# iOS
rustup target add aarch64-apple-ios aarch64-apple-ios-sim
```

Then:

```bash
npm start                  # Metro dev server
npm run android            # run on a connected device or emulator
npm run android:debug      # debug APK with the JavaScript bundled in
npm run ios                # run on a simulator
npm run bundle:android     # rebuild the Android JavaScript bundle
```

`npm run android` and `npm run android:debug` compile the engine with the `release-dev` Rust
profile, which has no fat LTO and 16 codegen units rather than one, so an engine edit does not
recompile the crate as a single unit. An engine timing taken on such a build is not the shipped
engine's: take it on `npm run android:standalone`, which compiles `release`. Export
`VELOQRS_RUST_PROFILE=release` to build a debug APK with the shipped profile, and export it again
for `npm run install:android`.

## Tests

```bash
npm test                   # Jest, the app
npm run test:tooling       # Jest, build scripts and hooks
npm run test:rust          # Rust, the veloqrs engine
npm run maestro:smoke      # end to end smoke flows (needs Maestro and a device or emulator)
npm run maestro:full       # all end to end flows
```

**The Maestro flows reset the app's data.** Do not run them on a phone you use. The tests, lint
and builds also run on GitHub Actions for every pull request.
## How it fits together

`modules/veloqrs` is the Rust engine. It owns storage, the intervals.icu and map tile
requests, and anything computed, and TypeScript reaches it through UniFFI. Sign-in, push
registration and backups talk to their servers from TypeScript. Route and section detection is the
`tracematch` crate, a git submodule at `modules/veloqrs/rust/tracematch`.

`src` is the app, Expo and React Native in TypeScript with `expo-router`, and Skia and d3-shape
for charts. `widget` holds the Android and iOS widgets and `push/ios` the iOS notification
extension. `oauth-proxy` is the Cloudflare Worker behind `auth.veloq.fit` (OAuth, push tokens, the
intervals.icu webhook relay). `.maestro` has the end to end flows and `scripts` the build, guard
and device helpers.

### Adding a data source

The engine asks its data source through two traits in
`modules/veloqrs/rust/veloqrs/src/net/source.rs`: `Source` for every read a sync, a backfill or a
fetch makes, and `SourceWrites` for what an upload sends. intervals.icu implements both in
`net/intervals/`. To read from another service:

* Implement `Source` and `SourceWrites` for a type in `net/<name>/`, building its requests on the
  shared `Transport` (`net/transport.rs`) so they go through the same pacing and retry.
* Point `LiveSource`, `LIVE_BASE_URL` and `live_source` in `net/live.rs` at the new type. Every
  caller holds a `LiveSource`, so nothing else changes.
* Answer in intervals.icu's shapes: the raw bodies the engine stores, sport type strings,
  `start_date_local` and stream names. The engine parses and stores those forms, so map the new
  service's answers into them as they arrive.

Some things are intervals.icu's and sit outside the seam: OAuth sign-in and its client id
(`src/features/auth/constants.ts`), the `oauth-proxy` worker with its push token store and
webhook relay, and the web links in `src/shared/app/constants.ts`.
## Contributing

Open an issue or a PR on [GitHub](https://github.com/evanjt/veloq). A security problem goes to
the private address in [SECURITY.md](SECURITY.md), not an issue. Before committing, run what
the hooks run (`npm run prepare` installs them):

```bash
npm run audit
npx tsc --noEmit
npm run lint               # no warnings allowed
npm test
```

A schema change needs a migration.

## License

[Apache 2.0](LICENSE). Third party notices are in `NOTICE` and `THIRD_PARTY_LICENSES.md`.

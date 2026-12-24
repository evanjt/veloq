# Third-Party Licenses

This document contains license information for third-party software included in Veloq.

## License Summary

All dependencies used in Veloq are compatible with commercial distribution. The majority use MIT or Apache-2.0 licenses.

### License Types Used

| License | Type | Commercial Use | Attribution Required |
|---------|------|----------------|---------------------|
| MIT | Permissive | Yes | Yes |
| Apache-2.0 | Permissive | Yes | Yes (+ NOTICE file) |
| BSD-2-Clause | Permissive | Yes | Yes |
| BSD-3-Clause | Permissive | Yes | Yes |
| ISC | Permissive | Yes | Yes |
| MPL-2.0 | Weak Copyleft | Yes | Yes (source availability) |
| Unicode-3.0 | Permissive | Yes | Yes |
| Zlib | Permissive | Yes | Minimal |
| CDLA-Permissive-2.0 | Permissive Data | Yes | Yes |
| Unlicense | Public Domain | Yes | No |
| CC0-1.0 | Public Domain | Yes | No |
| OFL-1.1 | Font licence | Yes | Yes (licence ships with the font) |
| BSL-1.0 (Boost) | Permissive | Yes | No |

---

## Native Engine (tracematch)

The tracematch Rust crate is developed by Evan Thomas and licensed under Apache-2.0.

### Rust Dependencies

#### MPL-2.0 Licensed (Mozilla Public License 2.0)

The following crates are licensed under MPL-2.0, a weak copyleft license. Source code for these crates is available at their respective repositories.

| Crate | Version | Repository |
|-------|---------|------------|
| uniffi | 0.30.0 | https://github.com/mozilla/uniffi-rs |
| uniffi_bindgen | 0.30.0 | https://github.com/mozilla/uniffi-rs |
| uniffi_build | 0.30.0 | https://github.com/mozilla/uniffi-rs |
| uniffi_core | 0.30.0 | https://github.com/mozilla/uniffi-rs |
| uniffi_internal_macros | 0.30.0 | https://github.com/mozilla/uniffi-rs |
| uniffi_macros | 0.30.0 | https://github.com/mozilla/uniffi-rs |
| uniffi_meta | 0.30.0 | https://github.com/mozilla/uniffi-rs |
| uniffi_pipeline | 0.30.0 | https://github.com/mozilla/uniffi-rs |
| uniffi_udl | 0.30.0 | https://github.com/mozilla/uniffi-rs |

**MPL-2.0 Compliance Note:** MPL-2.0 is a file-level copyleft license. Modifications to MPL-licensed files must be made available under MPL-2.0. The uniffi crates are used unmodified. Source code is available at the repository linked above.

#### ISC Licensed

| Crate | Version | Description |
|-------|---------|-------------|
| earcutr | 0.4.3 | Polygon triangulation |
| rustls-webpki | 0.103.8 | WebPKI certificate validation |
| untrusted | 0.9.0 | Input parsing utilities |

#### BSD-3-Clause Licensed

| Crate | Version | Description |
|-------|---------|-------------|
| subtle | 2.6.1 | Constant-time cryptographic operations |

#### BSD-2-Clause Licensed

| Crate | Version | Description |
|-------|---------|-------------|
| zerocopy | 0.8.31 | Zero-copy parsing |
| zerocopy-derive | 0.8.31 | Derive macros for zerocopy |

#### Unicode-3.0 Licensed

| Crate | Version | Description |
|-------|---------|-------------|
| icu_collections | 2.1.1 | ICU4X collections |
| icu_locale_core | 2.1.1 | ICU4X locale support |
| icu_normalizer | 2.1.1 | Unicode normalization |
| icu_normalizer_data | 2.1.1 | Normalization data |
| icu_properties | 2.1.2 | Unicode properties |
| icu_properties_data | 2.1.2 | Properties data |
| icu_provider | 2.1.1 | ICU4X data provider |
| litemap | 0.8.1 | Sorted key-value map |
| potential_utf | 0.1.4 | Potentially UTF string handling |
| tinystr | 0.8.2 | Small string type |
| writeable | 0.6.2 | Display trait extension |
| yoke | 0.8.1 | Zero-copy deserialization |
| yoke-derive | 0.8.1 | Derive macros for yoke |
| zerofrom | 0.1.6 | Zero-copy cloning |
| zerofrom-derive | 0.1.6 | Derive macros for zerofrom |
| zerotrie | 0.2.3 | Compact trie structure |
| zerovec | 0.11.5 | Zero-copy vectors |
| zerovec-derive | 0.11.2 | Derive macros for zerovec |

#### Zlib Licensed

| Crate | Version | Description |
|-------|---------|-------------|
| foldhash | 0.1.5 | Hash function |

#### CDLA-Permissive-2.0 Licensed

| Crate | Version | Description |
|-------|---------|-------------|
| webpki-roots | 1.0.5 | Mozilla CA certificate bundle |

#### Apache-2.0 AND ISC (Dual Requirement)

| Crate | Version | Description |
|-------|---------|-------------|
| ring | 0.17.14 | Cryptographic primitives |

**Note:** "AND" means both licenses must be satisfied. Both Apache-2.0 and ISC require attribution.

#### MIT OR Apache-2.0 (Dual Choice)

The majority of Rust dependencies are dual-licensed under MIT OR Apache-2.0. This includes:

- geo, geo-types (geospatial algorithms)
- rstar (R-tree spatial indexing)
- serde, serde_json (serialization)
- tokio, futures (async runtime)
- reqwest (HTTP client)
- rustls (TLS implementation)
- rayon (parallel processing)
- rusqlite (SQLite bindings)
- And many more...

For a complete list, run: `cargo tree --format "{p} {l}"` in the tracematch directory.

---

## JavaScript/TypeScript Dependencies

### Core Framework

| Package | License | Repository |
|---------|---------|------------|
| react | MIT | https://github.com/facebook/react |
| react-native | MIT | https://github.com/facebook/react-native |
| expo | MIT | https://github.com/expo/expo |
| expo-font | MIT | https://github.com/expo/expo |

### Maps and Graphics

| Package | License | Repository |
|---------|---------|------------|
| maplibre-gl | BSD-3-Clause | https://github.com/maplibre/maplibre-gl-js |
| @mapbox/polyline | BSD-3-Clause | https://github.com/mapbox/polyline |
| @shopify/react-native-skia | MIT | https://github.com/Shopify/react-native-skia |
| react-native-svg | MIT | https://github.com/software-mansion/react-native-svg |
| victory-native | MIT | https://github.com/FormidableLabs/victory |

### State Management

| Package | License | Repository |
|---------|---------|------------|
| @tanstack/react-query | MIT | https://github.com/TanStack/query |
| zustand | MIT | https://github.com/pmndrs/zustand |
| zod | MIT | https://github.com/colinhacks/zod |

### UI Components

| Package | License | Repository |
|---------|---------|------------|
| react-native-paper | MIT | https://github.com/callstack/react-native-paper |
| react-native-gesture-handler | MIT | https://github.com/software-mansion/react-native-gesture-handler |
| react-native-reanimated | MIT | https://github.com/software-mansion/react-native-reanimated |
| react-native-screens | MIT | https://github.com/software-mansion/react-native-screens |
| react-native-safe-area-context | MIT | https://github.com/th3rdwave/react-native-safe-area-context |

### Networking and Utilities

| Package | License | Repository |
|---------|---------|------------|
| i18next | MIT | https://github.com/i18next/i18next |
| react-i18next | MIT | https://github.com/i18next/react-i18next |
| @mantine/core | MIT | https://github.com/mantinedev/mantine |
| @mantine/dates | MIT | https://github.com/mantinedev/mantine |
| dayjs | MIT | https://github.com/iamkun/dayjs |
| @mantine/hooks | MIT | https://github.com/mantinedev/mantine |
| @mantine/notifications | MIT | https://github.com/mantinedev/mantine |
| intl-pluralrules | ISC | https://github.com/nicolo-ribaudo/intl-pluralrules |
| jpeg-js | BSD-3-Clause | https://github.com/jpeg-js/jpeg-js |
| jsqr | Apache-2.0 | https://github.com/cozmo/jsQR |

---

## Map Data Attribution

Map tiles and data require separate attribution from the libraries:

### OpenStreetMap

Map data from OpenStreetMap requires the following attribution:

> Map data © OpenStreetMap contributors

Link: https://www.openstreetmap.org/copyright

### Terrain Data

If using Mapbox or MapTiler terrain:
- Follow the respective provider's attribution requirements
- Typically requires logo or text attribution in map corner

---

## Address Data Attribution

A linked browser's connection shows the country its internet address was allocated to. The country comes from a table built from the delegated-extended statistics of the five regional internet registries, bundled in the app, and the address is never sent anywhere:

- AFRINIC: https://ftp.afrinic.net/pub/stats/afrinic/delegated-afrinic-extended-latest
- APNIC: https://ftp.apnic.net/stats/apnic/delegated-apnic-extended-latest
- ARIN: https://ftp.arin.net/pub/stats/arin/delegated-arin-extended-latest
- LACNIC: https://ftp.lacnic.net/pub/stats/lacnic/delegated-lacnic-extended-latest
- RIPE NCC: https://ftp.ripe.net/pub/stats/ripencc/delegated-ripencc-extended-latest

Free to download and use, with no warranty. `modules/veloqrs/rust/veloqrs/data/country/SNAPSHOT` names the date each table was taken.

---

## Full License Texts

### MIT License

```
MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Apache License 2.0

See: https://www.apache.org/licenses/LICENSE-2.0

### Mozilla Public License 2.0

See: https://www.mozilla.org/en-US/MPL/2.0/

### ISC License

```
ISC License

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

### BSD-3-Clause License

```
BSD 3-Clause License

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice,
   this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its contributors
   may be used to endorse or promote products derived from this software
   without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
ARE DISCLAIMED.
```

### Unicode License (Unicode-3.0)

See: https://www.unicode.org/license.txt

---

## Bundled Basemap Assets

The sprite sheet and the Latin glyph ranges ship inside the app so an offline
map keeps its icons and place labels. They are fetched by
`scripts/fetch-basemap-assets.mjs` and regenerated from the same source.

| Asset | Source | License |
|-------|--------|---------|
| Sprite sheet `ofm_f384` | OpenFreeMap | MIT |
| Noto Sans glyph ranges | Google Fonts | SIL Open Font License 1.1 |
| Manrope glyph ranges, rendered from `assets/fonts/` | The Manrope Project Authors, https://github.com/sharanda/manrope | SIL Open Font License 1.1, text in `assets/fonts/Manrope-OFL.txt` |

Vector tiles are fetched at runtime rather than bundled and carry the
OpenStreetMap attribution shown on every map surface.

---

## Bundled Typeface

The app draws in Manrope, embedded at build from `assets/fonts/`, with the
font's licence text beside the files in `assets/fonts/Manrope-OFL.txt`. The
store screenshot compositor (`scripts/store/store-templates.ts`) renders from the
same files.

| Asset | Source | License |
|-------|--------|---------|
| Manrope 400, 600 and 700 | The Manrope Project Authors, https://github.com/sharanda/manrope | SIL Open Font License 1.1 |

---

*Last updated: 2026-10-17*

## Direct shipped dependency register

This register lists every direct app and engine dependency. The in-app Third-party licences screen carries the same licence and repository links.

### JavaScript direct dependencies

| Package | Licence | Repository |
|---------|---------|------------|
| @expo/vector-icons | MIT | https://github.com/expo/vector-icons |
| @mapbox/polyline | BSD-3-Clause | https://github.com/mapbox/polyline |
| @react-native-async-storage/async-storage | MIT | https://github.com/react-native-async-storage/async-storage |
| @react-native-community/slider | MIT | https://github.com/callstack/react-native-slider |
| @shopify/react-native-skia | MIT | https://github.com/Shopify/react-native-skia |
| @tanstack/react-query | MIT | https://github.com/TanStack/query |
| @ubjs/core | MPL-2.0 | https://github.com/jhugman/uniffi-bindgen-react-native |
| d3-shape | ISC | https://github.com/d3/d3-shape |
| expo | MIT | https://github.com/expo/expo |
| expo-build-properties | MIT | https://github.com/expo/expo |
| expo-camera | MIT | https://github.com/expo/expo |
| expo-clipboard | MIT | https://github.com/expo/expo |
| expo-constants | MIT | https://github.com/expo/expo |
| expo-crypto | MIT | https://github.com/expo/expo |
| expo-document-picker | MIT | https://github.com/expo/expo |
| expo-file-system | MIT | https://github.com/expo/expo |
| expo-haptics | MIT | https://github.com/expo/expo |
| expo-keep-awake | MIT | https://github.com/expo/expo |
| expo-linear-gradient | MIT | https://github.com/expo/expo |
| expo-linking | MIT | https://github.com/expo/expo |
| expo-local-authentication | MIT | https://github.com/expo/expo |
| expo-localization | MIT | https://github.com/expo/expo |
| expo-location | MIT | https://github.com/expo/expo |
| expo-network | MIT | https://github.com/expo/expo |
| expo-notifications | MIT | https://github.com/expo/expo |
| expo-router | MIT | https://github.com/expo/expo |
| expo-screen-orientation | MIT | https://github.com/expo/expo |
| expo-secure-store | MIT | https://github.com/expo/expo |
| expo-sharing | MIT | https://github.com/expo/expo |
| expo-splash-screen | MIT | https://github.com/expo/expo |
| expo-status-bar | MIT | https://github.com/expo/expo |
| expo-symbols | MIT | https://github.com/expo/expo |
| expo-task-manager | MIT | https://github.com/expo/expo |
| expo-web-browser | MIT | https://github.com/expo/expo |
| i18next | MIT | https://github.com/i18next/i18next |
| @mantine/core | MIT | https://github.com/mantinedev/mantine |
| @mantine/dates | MIT | https://github.com/mantinedev/mantine |
| dayjs | MIT | https://github.com/iamkun/dayjs |
| @mantine/hooks | MIT | https://github.com/mantinedev/mantine |
| @mantine/notifications | MIT | https://github.com/mantinedev/mantine |
| intl-pluralrules | ISC | https://github.com/eemeli/intl-pluralrules |
| jpeg-js | BSD-3-Clause | https://github.com/jpeg-js/jpeg-js |
| jsqr | Apache-2.0 | https://github.com/cozmo/jsQR |
| react | MIT | https://github.com/facebook/react |
| react-i18next | MIT | https://github.com/i18next/react-i18next |
| react-native | MIT | https://github.com/facebook/react-native |
| react-native-ble-plx | Apache-2.0 | https://github.com/dotintent/react-native-ble-plx |
| react-native-body-highlighter | MIT | https://github.com/nicoss54/react-native-body-highlighter |
| react-native-cloud-storage | MIT | https://github.com/kuatsu/react-native-cloud-storage |
| react-native-gesture-handler | MIT | https://github.com/software-mansion/react-native-gesture-handler |
| react-native-health-connect | MIT | https://github.com/matinzd/react-native-health-connect |
| react-native-iap | MIT | https://github.com/hyodotdev/openiap |
| react-native-nitro-modules | MIT | https://github.com/mrousavy/nitro |
| react-native-paper | MIT | https://github.com/callstack/react-native-paper |
| react-native-reanimated | MIT | https://github.com/software-mansion/react-native-reanimated |
| react-native-safe-area-context | MIT | https://github.com/th3rdwave/react-native-safe-area-context |
| react-native-screens | MIT | https://github.com/software-mansion/react-native-screens |
| react-native-svg | MIT | https://github.com/software-mansion/react-native-svg |
| react-native-webview | MIT | https://github.com/react-native-webview/react-native-webview |
| react-native-worklets | MIT | https://github.com/software-mansion/react-native-reanimated |
| zod | MIT | https://github.com/colinhacks/zod |
| zustand | MIT | https://github.com/pmndrs/zustand |

### Rust direct dependencies

| Package | Licence | Repository |
|---------|---------|------------|
| uniffi | MPL-2.0 | https://github.com/mozilla/uniffi-rs |
| rusqlite | MIT | https://github.com/rusqlite/rusqlite |
| rusqlite_migration | MIT | https://github.com/cljoly/rusqlite_migration |
| rmp-serde | MIT | https://github.com/3Hren/msgpack-rust |
| postcard | MIT OR Apache-2.0 | https://github.com/jamesmunns/postcard |
| flate2 | MIT OR Apache-2.0 | https://github.com/rust-lang/flate2-rs |
| reqwest | MIT OR Apache-2.0 | https://github.com/seanmonstar/reqwest |
| tokio | MIT | https://github.com/tokio-rs/tokio |
| tokio-util | MIT | https://github.com/tokio-rs/tokio |
| futures | MIT OR Apache-2.0 | https://github.com/rust-lang/futures-rs |
| base64 | MIT OR Apache-2.0 | https://github.com/marshallpierce/rust-base64 |
| thiserror | MIT OR Apache-2.0 | https://github.com/dtolnay/thiserror |
| fitparser | MIT | https://github.com/stadelmanma/fitparse-rs |
| str0m | MIT OR Apache-2.0 | https://github.com/algesten/str0m |
| if-addrs | MIT OR BSD-3-Clause | https://github.com/messense/if-addrs |
| mio | MIT | https://github.com/tokio-rs/mio |
| hmac | MIT OR Apache-2.0 | https://github.com/RustCrypto/MACs |
| sha2 | MIT OR Apache-2.0 | https://github.com/RustCrypto/hashes |
| argon2 | MIT OR Apache-2.0 | https://github.com/RustCrypto/password-hashes |
| aes-gcm | Apache-2.0 OR MIT | https://github.com/RustCrypto/AEADs |
| getrandom | MIT OR Apache-2.0 | https://github.com/rust-random/getrandom |
| zeroize | Apache-2.0 OR MIT | https://github.com/RustCrypto/utils |
| unicode-normalization | MIT OR Apache-2.0 | https://github.com/unicode-rs/unicode-normalization |
| log | MIT OR Apache-2.0 | https://github.com/rust-lang/log |
| libc | MIT OR Apache-2.0 | https://github.com/rust-lang/libc |
| serde | MIT OR Apache-2.0 | https://github.com/serde-rs/serde |
| serde_json | MIT OR Apache-2.0 | https://github.com/serde-rs/json |
| chrono | MIT OR Apache-2.0 | https://github.com/chronotope/chrono |
| lru | MIT | https://github.com/jeromefroe/lru-rs |
| rayon | MIT OR Apache-2.0 | https://github.com/rayon-rs/rayon |
| png | MIT OR Apache-2.0 | https://github.com/image-rs/image-png |
| crc32fast | MIT OR Apache-2.0 | https://github.com/srijs/rust-crc32fast |
| tempfile | MIT OR Apache-2.0 | https://github.com/Stebalien/tempfile |
| rstar | MIT OR Apache-2.0 | https://github.com/georust/rstar |
| zip | MIT | https://github.com/zip-rs/zip2 |
| flate2 | MIT OR Apache-2.0 | https://github.com/rust-lang/flate2-rs |
| quick-xml | MIT | https://github.com/tafia/quick-xml |
| bzip2 | MIT OR Apache-2.0 | https://github.com/trifectatechfoundation/bzip2-rs |
| lzma-rust2 | Apache-2.0 | https://github.com/hasenbanck/lzma-rust2 |
| ruzstd | MIT | https://github.com/KillingSpark/zstd-rs |
| sevenz-rust2 | Apache-2.0 | https://github.com/hasenbanck/sevenz-rust |
| android_logger | MIT OR Apache-2.0 | https://github.com/rust-mobile/android_logger-rs |
| jni | MIT OR Apache-2.0 | https://github.com/jni-rs/jni-rs |
| oslog | MIT | https://github.com/steven-joruk/oslog |
| geo | MIT OR Apache-2.0 | https://github.com/georust/geo |
| web-time | MIT OR Apache-2.0 | https://github.com/daxpedda/web-time |
| tokio-rustls | MIT OR Apache-2.0 | https://github.com/rustls/tokio-rustls |
| hyper | MIT | https://github.com/hyperium/hyper |
| hyper-util | MIT | https://github.com/hyperium/hyper-util |
| http-body-util | MIT | https://github.com/hyperium/http-body |
| bytes | MIT | https://github.com/tokio-rs/bytes |
| rcgen | MIT OR Apache-2.0 | https://github.com/rustls/rcgen |
| socket2 | MIT OR Apache-2.0 | https://github.com/rust-lang/socket2 |
| rustix | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT | https://github.com/bytecodealliance/rustix |

### Released binary direct dependencies

The released binaries (`veloq-cli`, `veloq-unseal`, the `veloq-python` wheel) and the link library and client they are built on ship these crates. The in-app licences screen does not carry them.

| Package | Licence | Repository |
|---------|---------|------------|
| aes-gcm | Apache-2.0 OR MIT | https://github.com/RustCrypto/AEADs |
| argon2 | MIT OR Apache-2.0 | https://github.com/RustCrypto/password-hashes |
| base64 | MIT OR Apache-2.0 | https://github.com/marshallpierce/rust-base64 |
| bzip2 | MIT OR Apache-2.0 | https://github.com/trifectatechfoundation/bzip2-rs |
| chrono | MIT OR Apache-2.0 | https://github.com/chronotope/chrono |
| clap | MIT OR Apache-2.0 | https://github.com/clap-rs/clap |
| fitparser | MIT | https://github.com/stadelmanma/fitparse-rs |
| flate2 | MIT OR Apache-2.0 | https://github.com/rust-lang/flate2-rs |
| geo | MIT OR Apache-2.0 | https://github.com/georust/geo |
| getrandom | MIT OR Apache-2.0 | https://github.com/rust-random/getrandom |
| hmac | MIT OR Apache-2.0 | https://github.com/RustCrypto/MACs |
| if-addrs | MIT OR BSD-3-Clause | https://github.com/messense/if-addrs |
| log | MIT OR Apache-2.0 | https://github.com/rust-lang/log |
| lzma-rust2 | Apache-2.0 | https://github.com/hasenbanck/lzma-rust2 |
| mdns-sd | Apache-2.0 OR MIT | https://github.com/keepsimple1/mdns-sd |
| mio | MIT | https://github.com/tokio-rs/mio |
| notify | CC0-1.0 | https://github.com/notify-rs/notify |
| pyo3 | MIT OR Apache-2.0 | https://github.com/pyo3/pyo3 |
| qrcode | MIT OR Apache-2.0 | https://github.com/kennytm/qrcode-rust |
| quick-xml | MIT | https://github.com/tafia/quick-xml |
| ratatui | MIT | https://github.com/ratatui/ratatui |
| rayon | MIT OR Apache-2.0 | https://github.com/rayon-rs/rayon |
| rstar | MIT OR Apache-2.0 | https://github.com/georust/rstar |
| rustix | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT | https://github.com/bytecodealliance/rustix |
| rustls | Apache-2.0 OR ISC OR MIT | https://github.com/rustls/rustls |
| rustls-pki-types | MIT OR Apache-2.0 | https://github.com/rustls/pki-types |
| ruzstd | MIT | https://github.com/KillingSpark/zstd-rs |
| serde | MIT OR Apache-2.0 | https://github.com/serde-rs/serde |
| serde_json | MIT OR Apache-2.0 | https://github.com/serde-rs/json |
| sevenz-rust2 | Apache-2.0 | https://github.com/hasenbanck/sevenz-rust |
| sha2 | MIT OR Apache-2.0 | https://github.com/RustCrypto/hashes |
| socket2 | MIT OR Apache-2.0 | https://github.com/rust-lang/socket2 |
| str0m | MIT OR Apache-2.0 | https://github.com/algesten/str0m |
| subtle | BSD-3-Clause | https://github.com/dalek-cryptography/subtle |
| tempfile | MIT OR Apache-2.0 | https://github.com/Stebalien/tempfile |
| thiserror | MIT OR Apache-2.0 | https://github.com/dtolnay/thiserror |
| tungstenite | MIT OR Apache-2.0 | https://github.com/snapview/tungstenite-rs |
| unicode-normalization | (MIT OR Apache-2.0) AND Unicode-3.0 | https://github.com/unicode-rs/unicode-normalization |
| web-time | MIT OR Apache-2.0 | https://github.com/daxpedda/web-time |
| zeroize | Apache-2.0 OR MIT | https://github.com/RustCrypto/utils |
| zip | MIT | https://github.com/zip-rs/zip2 |

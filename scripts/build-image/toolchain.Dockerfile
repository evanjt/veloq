# syntax=docker/dockerfile:1
#
# The toolchain layer of the build image: the compilers and SDKs a Rust, Node
# and Android build needs, and nothing of the repository. It is rebuilt when a
# pin changes and by nothing else, and tagged by a hash of the files that pin
# it (`toolchainTag` in scripts/lib/build-container.js).
#
# Build from the repository root, which supplies rust-toolchain.toml:
#   docker build -f scripts/build-image/toolchain.Dockerfile \
#     --build-arg NODE_MAJOR="$(cat .nvmrc)" .
#
# Everything the build writes lives under directories any user can write, so a
# container started with the host's uid and gid can build in it.
ARG NODE_MAJOR
FROM node:${NODE_MAJOR}-bookworm

ARG CARGO_NDK_VERSION=4.1.2
# The Android pieces the pinned React Native builds with: its version catalog
# names the NDK, the build tools and the compile SDK.
ARG ANDROID_NDK=27.1.12297006
ARG ANDROID_BUILD_TOOLS=37.0.0
ARG ANDROID_PLATFORM=android-37.0
ARG ANDROID_CMDLINE_TOOLS=11076708
ARG ANDROID_CMDLINE_TOOLS_SHA256=2d2d50857e4eb553af5a6dc3ad507a17adf43d115264b1afc116f95c92e5e258
ARG RUSTUP_INIT_URL=https://static.rust-lang.org/rustup/dist/x86_64-unknown-linux-gnu/rustup-init

ENV LANG=en_AU.UTF-8 \
    LC_ALL=en_AU.UTF-8 \
    HOME=/home/build \
    RUSTUP_HOME=/opt/rustup \
    CARGO_HOME=/opt/cargo \
    GRADLE_USER_HOME=/opt/gradle \
    ANDROID_HOME=/opt/android-sdk \
    ANDROID_SDK_ROOT=/opt/android-sdk \
    JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64 \
    PATH=/opt/cargo/bin:/opt/android-sdk/cmdline-tools/latest/bin:/opt/android-sdk/platform-tools:${PATH}

RUN umask 000 \
 && apt-get update \
 && apt-get install -y --no-install-recommends \
      build-essential ca-certificates clang cmake curl git locales ninja-build \
      openjdk-17-jdk-headless pkg-config python3 rsync unzip zip \
 && sed -i 's/^# *en_AU.UTF-8/en_AU.UTF-8/' /etc/locale.gen && locale-gen \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p "$HOME" "$RUSTUP_HOME" "$CARGO_HOME" "$GRADLE_USER_HOME" "$ANDROID_HOME" \
 && chmod 1777 "$HOME"

# The compiler release is the one rust-toolchain.toml pins, with the Android
# targets the build adds to it.
COPY rust-toolchain.toml /tmp/rust-toolchain.toml
RUN umask 000 \
 && channel=$(sed -n 's/^channel *= *"\(.*\)"/\1/p' /tmp/rust-toolchain.toml) \
 && test -n "$channel" \
 && curl -fsSL "$RUSTUP_INIT_URL" -o /tmp/rustup-init \
 && chmod +x /tmp/rustup-init \
 && /tmp/rustup-init -y --no-modify-path --profile minimal --default-toolchain "$channel" \
      -c rustfmt -c clippy \
      -t aarch64-linux-android -t armv7-linux-androideabi -t x86_64-linux-android -t i686-linux-android \
 && rm /tmp/rustup-init /tmp/rust-toolchain.toml \
 && cargo install cargo-ndk --locked --version "$CARGO_NDK_VERSION" \
 && rm -rf "$CARGO_HOME/registry" "$CARGO_HOME/git"

RUN umask 000 \
 && curl -fsSL "https://dl.google.com/android/repository/commandlinetools-linux-${ANDROID_CMDLINE_TOOLS}_latest.zip" -o /tmp/cmdline-tools.zip \
 && echo "${ANDROID_CMDLINE_TOOLS_SHA256}  /tmp/cmdline-tools.zip" | sha256sum -c - \
 && mkdir -p "$ANDROID_HOME/cmdline-tools" \
 && unzip -q /tmp/cmdline-tools.zip -d "$ANDROID_HOME/cmdline-tools" \
 && mv "$ANDROID_HOME/cmdline-tools/cmdline-tools" "$ANDROID_HOME/cmdline-tools/latest" \
 && rm /tmp/cmdline-tools.zip \
 && yes | sdkmanager --licenses >/dev/null \
 && sdkmanager "platform-tools" "platforms;${ANDROID_PLATFORM}" "build-tools;${ANDROID_BUILD_TOOLS}" "ndk;${ANDROID_NDK}" \
 && chmod -R a+rwX "$ANDROID_HOME"

RUN mkdir -p /work && chmod 777 /work
WORKDIR /work

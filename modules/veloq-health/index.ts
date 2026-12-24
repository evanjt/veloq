// Native side of the Apple Health read, reached through
// requireOptionalNativeModule('VeloqHealth'). The Android side only names an app from its id. This
// entry exists so the local module resolves as a package; Expo autolinking
// registers the native side from expo-module.config.json.
export {};

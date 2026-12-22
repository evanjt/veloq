// Native bridge for the app lock's phone-local store. The app consumes the native module via
// requireOptionalNativeModule('VeloqAppLock') in src/shared/app/appLock.ts.
// This entry exists so the local module resolves as a package; Expo autolinking
// registers the native side from expo-module.config.json, independent of this file.
export {};

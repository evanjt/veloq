// Native side of the bridges in src/shared/native, one Expo module per concern,
// each reached through its accessor in src/shared/native/modules.ts: the backup
// attribute (VeloqBackupExclusion), the atomic replace (VeloqReplaceFile), the
// image disk cache (VeloqImageCache), the platform key (VeloqPlatformKey), the
// password prompt (VeloqPasswordSave), the backup folder (VeloqBackupFolder),
// the shared Documents/Veloq (VeloqSharedDocuments), the save to a place the
// athlete picks (VeloqSaveDocument), Google Drive (VeloqGoogleDrive) and the
// app's storage figure (VeloqAppStorageStats). Each is built for the platforms
// that have it. This entry exists so the local module resolves as a package;
// Expo autolinking registers the native side from expo-module.config.json.
export {};

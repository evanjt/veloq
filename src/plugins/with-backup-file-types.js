const { withInfoPlist, withAndroidManifest, AndroidConfig } = require('expo/config-plugins');

/** Every name the import's walk reads, generated from its table in `veloq-import`. */
const READABLE = require('../shared/native/readable.generated.json');

/**
 * Expo config plugin that declares the app's backup files to the system, so a
 * backup opened from mail, Files or a file manager is offered to the app.
 *
 * iOS exports a type for each of the app's own extensions and lists them as
 * documents it owns. A record backup is a plain zip, so the app is an
 * alternate for every zip archive and every gzip file rather than their owner.
 * An opened file is copied into the app, never edited where it lies.
 *
 * Activity files (FIT, GPX, TCX) and the archive formats the system does not
 * declare (xz, 7z, Zstandard) belong to no app, so their types are imported
 * rather than exported: an exported declaration claims the extension for every
 * app on the device, while an imported one gives way to any app that exports
 * its own. The app opens every type the import reads as an alternate, beside
 * the apps that own them. The types and extensions come from the walk's table.
 *
 * Android gets a VIEW filter for the activity and archive types and one for each extension, in any case and after any number of dots. A
 * content provider rarely names the file in its path, so the extension filter
 * catches a file manager's and the zip filter carries the rest; the restore
 * reads the file's first bytes when the name says nothing. A shared file comes
 * through expo-sharing's SEND filter, declared beside this plugin in the app
 * config.
 */

/** The legacy settings backup, a JSON file. */
const BACKUP_TYPE = {
  UTTypeIdentifier: 'com.veloq.app.backup',
  UTTypeDescription: 'Veloq Backup',
  UTTypeConformsTo: ['public.json', 'public.data'],
  UTTypeTagSpecification: { 'public.filename-extension': ['veloq'] },
};

/** The legacy database backup, an SQLite file. */
const DATABASE_BACKUP_TYPE = {
  UTTypeIdentifier: 'com.veloq.app.database-backup',
  UTTypeDescription: 'Veloq Database Backup',
  UTTypeConformsTo: ['public.data'],
  UTTypeTagSpecification: { 'public.filename-extension': ['veloqdb'] },
};

/** A sealed record backup, a container of its own rather than a zip archive. */
const SEALED_BACKUP_TYPE = {
  UTTypeIdentifier: 'com.veloq.app.sealed-backup',
  UTTypeDescription: 'Veloq Sealed Backup',
  UTTypeConformsTo: ['public.data'],
  UTTypeTagSpecification: { 'public.filename-extension': ['sealed'] },
};

/** The identifiers the system declares, which the app opens but never declares again. */
const SYSTEM_TYPES = new Set([
  'public.zip-archive',
  'public.tar-archive',
  'public.bzip2-archive',
  'org.gnu.gnu-zip-archive',
  'org.gnu.gnu-zip-tar-archive',
]);

/** What a type the app imports is called, and what it conforms to, by the walk's format. */
const FORMAT_TYPES = {
  // No system type and no shared identifier covers FIT. `public.content` lets AirDrop carry it.
  Fit: { description: 'FIT Activity', conformsTo: ['public.data', 'public.content'] },
  Gpx: { description: 'GPX Activity', conformsTo: ['public.xml'] },
  Tcx: { description: 'TCX Activity', conformsTo: ['public.xml'] },
  Xz: { description: 'XZ Archive', conformsTo: ['public.data', 'public.archive'] },
  SevenZip: { description: '7-Zip Archive', conformsTo: ['public.data', 'public.archive'] },
  Zstd: { description: 'Zstandard Archive', conformsTo: ['public.data', 'public.archive'] },
};

/**
 * One imported declaration for each identifier the walk's table names that the system does not,
 * carrying every extension and MIME type of the rows that name it.
 */
function importedTypes(rows) {
  const byType = new Map();
  for (const row of rows) {
    for (const uti of row.uttypes) {
      if (SYSTEM_TYPES.has(uti)) continue;
      const kind = FORMAT_TYPES[row.format];
      if (!kind) throw new Error(`no type description for the ${row.format} format`);
      const held = byType.get(uti) ?? { kind, extensions: [], mimeTypes: [] };
      held.extensions.push(row.suffix.slice(1));
      held.mimeTypes.push(...row.mimeTypes.filter((mime) => !held.mimeTypes.includes(mime)));
      byType.set(uti, held);
    }
  }
  return [...byType].map(([uti, { kind, extensions, mimeTypes }]) => ({
    UTTypeIdentifier: uti,
    UTTypeDescription: kind.description,
    UTTypeConformsTo: kind.conformsTo,
    UTTypeTagSpecification: {
      'public.filename-extension': extensions,
      'public.mime-type': mimeTypes,
    },
  }));
}

/** The types the app declares as its own, which it alone defines. */
const EXPORTED_TYPES = [BACKUP_TYPE, DATABASE_BACKUP_TYPE, SEALED_BACKUP_TYPE];

/** The activity and archive types the app reads but does not own. */
const IMPORTED_TYPES = importedTypes(READABLE);

const uniqueTypes = (rows) => [...new Set(rows.flatMap((row) => row.uttypes))];

const DOCUMENT_TYPES = [
  {
    CFBundleTypeName: BACKUP_TYPE.UTTypeDescription,
    CFBundleTypeRole: 'Viewer',
    LSHandlerRank: 'Owner',
    LSItemContentTypes: [BACKUP_TYPE.UTTypeIdentifier],
  },
  {
    CFBundleTypeName: DATABASE_BACKUP_TYPE.UTTypeDescription,
    CFBundleTypeRole: 'Viewer',
    LSHandlerRank: 'Owner',
    LSItemContentTypes: [DATABASE_BACKUP_TYPE.UTTypeIdentifier],
  },
  {
    CFBundleTypeName: SEALED_BACKUP_TYPE.UTTypeDescription,
    CFBundleTypeRole: 'Viewer',
    LSHandlerRank: 'Owner',
    LSItemContentTypes: [SEALED_BACKUP_TYPE.UTTypeIdentifier],
  },
  {
    CFBundleTypeName: 'Activity Archive',
    CFBundleTypeRole: 'Viewer',
    LSHandlerRank: 'Alternate',
    LSItemContentTypes: uniqueTypes(READABLE.filter((row) => row.container)),
  },
  {
    CFBundleTypeName: 'Activity File',
    CFBundleTypeRole: 'Viewer',
    LSHandlerRank: 'Alternate',
    LSItemContentTypes: uniqueTypes(READABLE.filter((row) => !row.container)),
  },
];

/** Replace the entries this plugin owns by key, keeping any another plugin added. */
function mergeBy(existing, own, key) {
  const ours = new Set(own.map((entry) => entry[key]));
  return [...(existing ?? []).filter((entry) => !ours.has(entry[key])), ...own];
}

/** Drop the entries another declaration of this plugin owns, so a type sits in one list only. */
function without(existing, own, key) {
  const ours = new Set(own.map((entry) => entry[key]));
  return (existing ?? []).filter((entry) => !ours.has(entry[key]));
}

function setBackupDocumentTypes(plist) {
  return {
    ...plist,
    UTExportedTypeDeclarations: mergeBy(
      without(plist.UTExportedTypeDeclarations, IMPORTED_TYPES, 'UTTypeIdentifier'),
      EXPORTED_TYPES,
      'UTTypeIdentifier'
    ),
    UTImportedTypeDeclarations: mergeBy(
      without(plist.UTImportedTypeDeclarations, EXPORTED_TYPES, 'UTTypeIdentifier'),
      IMPORTED_TYPES,
      'UTTypeIdentifier'
    ),
    CFBundleDocumentTypes: mergeBy(plist.CFBundleDocumentTypes, DOCUMENT_TYPES, 'CFBundleTypeName'),
    LSSupportsOpeningDocumentsInPlace: false,
  };
}

/** The tag marking a filter this plugin wrote, so a second run replaces it. */
const GENERATED_TAG = 'veloq-backup-file-types';

const action = (name) => ({ $: { 'android:name': name } });
const VIEW = action('android.intent.action.VIEW');
const DEFAULT = action('android.intent.category.DEFAULT');

/**
 * The platform reads `android:pathPattern` with a simple matcher where only a backslash, `.` and
 * `*` are special, so a letter set such as `[gG]` is compared as plain text and matches nothing.
 * Letter sets belong to `pathAdvancedPattern`, from API 31, and the app's floor is API 28. So each
 * extension is written out as the casings a file is given: lower, upper and capitalised.
 */
const casings = (extension) => [
  ...new Set([
    extension.toLowerCase(),
    extension.toUpperCase(),
    extension.charAt(0).toUpperCase() + extension.slice(1).toLowerCase(),
  ]),
];

/**
 * A path pattern has no backtracking, so its `.*` stops at the first dot it can.
 * One pattern per count of dots before the extension covers `ride.2026.fit`. The backslash before
 * each dot is doubled, for the XML resource reader.
 */
const MAX_EXTRA_DOTS = 3;
function endingInAnyDepth(extension) {
  const patterns = [];
  for (const casing of casings(extension)) {
    for (let extra = 0; extra <= MAX_EXTRA_DOTS; extra += 1) {
      patterns.push(`.*${'\\\\..*'.repeat(extra)}\\\\.${casing}`);
    }
  }
  return patterns;
}

/**
 * The types a mail or cloud-drive link carries when its path names no file, and that a shared
 * file comes as: every type the walk's table names, and the bare data type a provider gives a
 * file it does not know.
 */
const ACTIVITY_MIME_TYPES = [
  ...new Set([...READABLE.flatMap((row) => row.mimeTypes), 'application/octet-stream']),
];

const OWN_EXTENSIONS = ['veloq', 'veloqdb', 'sealed'];
const ACTIVITY_EXTENSIONS = READABLE.map((row) => row.suffix.slice(1));

const pathPatterns = [
  ...[...OWN_EXTENSIONS, ...ACTIVITY_EXTENSIONS].flatMap(endingInAnyDepth),
];

const VIEW_FILTERS = [
  {
    $: { [GENERATED_TAG]: 'true' },
    action: [VIEW],
    category: [DEFAULT],
    data: [
      { $: { 'android:scheme': 'content' } },
      { $: { 'android:scheme': 'file' } },
      ...ACTIVITY_MIME_TYPES.map((type) => ({ $: { 'android:mimeType': type } })),
    ],
  },
  {
    $: { [GENERATED_TAG]: 'true' },
    action: [VIEW],
    category: [DEFAULT],
    data: [
      { $: { 'android:scheme': 'content' } },
      { $: { 'android:scheme': 'file' } },
      { $: { 'android:host': '*' } },
      { $: { 'android:mimeType': '*/*' } },
      ...pathPatterns.map((pattern) => ({ $: { 'android:pathPattern': pattern } })),
    ],
  },
];

function setBackupIntentFilters(manifest) {
  const activity = AndroidConfig.Manifest.getMainActivityOrThrow(manifest);
  const kept = (activity['intent-filter'] ?? []).filter(
    (filter) => filter.$?.[GENERATED_TAG] !== 'true'
  );
  activity['intent-filter'] = [...kept, ...VIEW_FILTERS];
  return manifest;
}

function withBackupFileTypes(config) {
  config = withInfoPlist(config, (mod) => {
    mod.modResults = setBackupDocumentTypes(mod.modResults);
    return mod;
  });
  return withAndroidManifest(config, (mod) => {
    mod.modResults = setBackupIntentFilters(mod.modResults);
    return mod;
  });
}

module.exports = withBackupFileTypes;
module.exports.ACTIVITY_MIME_TYPES = ACTIVITY_MIME_TYPES;

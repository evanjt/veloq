#!/usr/bin/env node
// Reads `node_modules` on purpose: this patches the installed package, which is the
// environment and not a tracked file.
//
// expo-sharing resolves each file another Android app shares by copying it into the cache
// under the name the sending app's provider reports, with no check on that name. A name
// holding a separator or `..` walks out of the cache into the app's private storage, so any
// installed app could overwrite the library database or the settings by sharing a file. A name
// from another app is data, never a path: this copies each shared file into a folder of its
// own under `cache/shared-into/`, under the last component of its name only, and refuses a
// target whose canonical path is not inside that folder. Two shares of one name no longer
// meet, and the payload's `originalName` is the reduced name.
const { definePatch, runCli } = require('./lib');

const FILE =
  'android/src/main/java/expo/modules/sharing/dataParsers/ResolvingShareIntentDataParser.kt';
const VERSION = '58.0.19';
const HASH = 'f67ee659bdf71d0790a4d86e1b5ba1392ad586ab14d4c718df4c93e5f45ef6ba';

const EDITS = [
  [
    `      val fileName = getFileName(contentResolver, uri) ?: "unknown"
`,
    `      val fileName = safeFileName(getFileName(contentResolver, uri))
`,
  ],
  [
    `      val file = File(context.cacheDir, fileName)
`,
    `      val folder = File(File(context.cacheDir, "shared-into"), java.util.UUID.randomUUID().toString())
      folder.mkdirs()
      val file = File(folder, fileName)
      if (file.canonicalFile.parentFile != folder.canonicalFile) {
        throw SecurityException("A shared file's name leaves its folder")
      }
`,
  ],
  [
    `    private fun getFileName(resolver: ContentResolver, uri: Uri): String? {`,
    `    /** The last component of a name another app sent: never a path, never empty, never a dot name. */
    private fun safeFileName(name: String?): String {
      val last = (name ?: "").substringAfterLast('/').substringAfterLast('\\\\')
        .filter { !it.isISOControl() }
        .take(128)
      return if (last.isBlank() || last.all { it == '.' }) "shared" else last
    }

    private fun getFileName(resolver: ContentResolver, uri: Uri): String? {`,
  ],
];

const patch = definePatch({
  id: 'expo-sharing',
  label: 'Sharing patch',
  sourceName: 'Sharing',
  package: 'expo-sharing',
  version: VERSION,
  file: FILE,
  hash: HASH,
  edits: EDITS,
});

if (require.main === module) runCli('expo-sharing', patch.applyPatch);

module.exports = { ...patch };

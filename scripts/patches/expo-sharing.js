#!/usr/bin/env node
// Reads `node_modules` on purpose: this patches the installed package, which is the
// environment and not a tracked file.
//
// Two defects in the installed package, each fixed in its own file.
//
// expo-sharing resolves each file another Android app shares by copying it into the cache
// under the name the sending app's provider reports, with no check on that name. A name
// holding a separator or `..` walks out of the cache into the app's private storage, so any
// installed app could overwrite the library database or the settings by sharing a file. A name
// from another app is data, never a path: this copies each shared file into a folder of its
// own under `cache/shared-into/`, under the last component of its name only, and refuses a
// target whose canonical path is not inside that folder. Two shares of one name no longer
// meet, and the payload's `originalName` is the reduced name.
//
// `SharingModule.kt` hands read access to the shared file to every app that answers the share
// chooser, before anyone is picked: it queries the chooser's targets and calls
// `grantUriPermission` for each. Nothing revokes those grants, so an installed app with no
// permissions can read the file, and any later file shared under the same name, until the phone
// restarts. The patch removes that query and loop. The read flag already on the send intent
// grants the picked app alone, for as long as its task holds the intent, so the pick still reads
// the file.
const { definePatch, runCli } = require('./lib');

const PARSER =
  'android/src/main/java/expo/modules/sharing/dataParsers/ResolvingShareIntentDataParser.kt';
const PARSER_HASH = 'f67ee659bdf71d0790a4d86e1b5ba1392ad586ab14d4c718df4c93e5f45ef6ba';
const MODULE = 'android/src/main/java/expo/modules/sharing/SharingModule.kt';
const MODULE_HASH = '907a59803abc4959ea88228c9dea927b096d63c1662aae96e1ef1685482281c8';
const VERSION = '58.0.19';

const PARSER_EDITS = [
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

// The import pair is one line with the line after it, so no replacement is empty: an empty
// patched form would match every position in the file when the patch is taken back out.
const MODULE_EDITS = [
  [
    `import android.content.pm.PackageManager
import android.net.Uri
`,
    `import android.net.Uri
`,
  ],
  [
    `        val resInfoList = context.packageManager.queryIntentActivities(
          intent,
          PackageManager.MATCH_DEFAULT_ONLY
        )
        resInfoList.forEach {
          val packageName = it.activityInfo.packageName
          context.grantUriPermission(packageName, contentUri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        pendingPromise = promise
`,
    `        pendingPromise = promise
`,
  ],
];

const patch = definePatch({
  id: 'expo-sharing',
  label: 'Sharing patch',
  sourceName: 'Sharing',
  package: 'expo-sharing',
  version: VERSION,
  files: [
    { file: PARSER, hash: PARSER_HASH, edits: PARSER_EDITS },
    { file: MODULE, hash: MODULE_HASH, edits: MODULE_EDITS },
  ],
});

if (require.main === module) runCli('expo-sharing', patch.applyPatch);

module.exports = { ...patch };

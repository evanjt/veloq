const { withMainActivity, AndroidConfig, CodeGenerator } = require('expo/config-plugins');

/**
 * Expo config plugin that makes each intent delivered to `MainActivity` its
 * own intent.
 *
 * The activity is `singleTask`. When the system kills the process but keeps the
 * task, a widget, shortcut or notification tap recreates the activity with the
 * intent the task first started with and passes the tapped link to
 * `onNewIntent`. React Native drops that link while the app is still loading,
 * and `getInitialURL` reads the activity's intent, so without this the launch
 * link is the stale first one.
 */

/**
 * Health Connect opens the app with an intent that carries no link: the permission rationale, and
 * the permission usage view Android 14 and later route here. Such an intent gets the health data
 * link as its data and the VIEW action React Native reads a link under, so the router opens that page rather than the Feed. `onCreate` reads it from
 * the launch intent, and `onNewIntent` from a later one.
 */
const OVERRIDE = `  /** Give a Health Connect privacy intent the health data link as its data. */
  private fun linkHealthPrivacyIntent(intent: Intent) {
    val rationale = intent.action == "androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE"
    val usage =
      intent.action == "android.intent.action.VIEW_PERMISSION_USAGE" &&
        intent.hasCategory("android.intent.category.HEALTH_PERMISSIONS")
    if (rationale || usage) {
      intent.data = Uri.parse("veloq://health-data")
      // React Native reports a launch or new link only for a VIEW intent.
      intent.action = Intent.ACTION_VIEW
    }
  }

  override fun onNewIntent(intent: Intent) {
    linkHealthPrivacyIntent(intent)
    setIntent(intent)
    super.onNewIntent(intent)
  }`;

const ON_CREATE_LINK = `    linkHealthPrivacyIntent(intent)`;

/** Add the override to a Kotlin `MainActivity`, once however often it runs. */
function withNewIntentKept(contents) {
  const imported = AndroidConfig.CodeMod.addImports(
    contents,
    ['android.content.Intent', 'android.net.Uri'],
    false
  );
  const withOverride = CodeGenerator.mergeContents({
    src: imported,
    newSrc: OVERRIDE,
    tag: 'veloq-new-intent',
    anchor: /^class MainActivity\b.*\{\s*$/,
    offset: 1,
    comment: '  //',
  }).contents;
  return CodeGenerator.mergeContents({
    src: withOverride,
    newSrc: ON_CREATE_LINK,
    tag: 'veloq-health-privacy-create',
    anchor: /^\s*super\.onCreate\(null\)\s*$/,
    offset: 0,
    comment: '    //',
  }).contents;
}

function withAndroidNewIntent(config) {
  return withMainActivity(config, (mod) => {
    if (mod.modResults.language !== 'kt') {
      throw new Error('with-android-new-intent expects a Kotlin MainActivity');
    }
    mod.modResults.contents = withNewIntentKept(mod.modResults.contents);
    return mod;
  });
}

module.exports = withAndroidNewIntent;
module.exports.withNewIntentKept = withNewIntentKept;

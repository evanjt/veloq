package com.veloq

import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequest
import java.security.MessageDigest
import java.util.concurrent.TimeUnit
import org.json.JSONObject

/** Decisions the background Garmin check's schedule and its worker share. */
internal object GarminCheckDecision {
  /**
   * One entry the engine owes the athlete: posted, then confirmed. [type] is the registry kind that
   * names its channel, null for an entry from before the engine said, which reads as recorded.
   * [replace] is an update of an entry the platform already confirmed, shown only while that entry
   * is still in the tray.
   */
  data class Owed(
    val key: String,
    val title: String,
    val body: String,
    val type: String? = null,
    val replace: Boolean = false)

  /** The one notice the engine owes for a key Garmin refused, said once per key. */
  data class Notice(val key: String, val title: String, val body: String)

  /** The key refusal notice's tag and the screen its tap opens, the Garmin connector. */
  const val NOTICE_TAG = "garmin-key-refused"
  const val NOTICE_LINK = "veloq://garmin-connector"

  /**
   * The engine's answer to one check. [stored] counts the rides it stored, [token] is the token to
   * keep, null to keep the one held.
   * [endsSchedule] is an answer that says the next tick would do nothing either: the check is
   * turned off, or there is no key Garmin accepts. The schedule is set again when the app next
   * leaves the screen.
   */
  data class Answer(val outcome: String, val stored: Int, val token: String?, val owed: List<Owed>, val notice: Notice? = null) {
    val endsSchedule: Boolean get() = outcome in ENDING
  }

  private val ENDING = setOf("off", "noKey", "keyRejected")

  /** The check runs in the last hour of every three, so two to three hours apart. */
  private const val PERIOD_HOURS = 3L
  private const val FLEX_HOURS = 1L

  /**
   * The schedule runs while a Garmin key is held and the engine says the check is wanted, with or
   * without a widget placed. Null cancels it. KEEP leaves a running schedule alone, so asking again
   * never resets its clock.
   */
  fun periodic(keyHeld: Boolean, wanted: Boolean): ExistingPeriodicWorkPolicy? =
    if (keyHeld && wanted) ExistingPeriodicWorkPolicy.KEEP else null

  /** Every two to three hours, and only with a network, since a check with none sends nothing. */
  fun request(): PeriodicWorkRequest =
    PeriodicWorkRequest.Builder(
      GarminCheckWorker::class.java,
      PERIOD_HOURS, TimeUnit.HOURS,
      FLEX_HOURS, TimeUnit.HOURS)
      .setConstraints(
        Constraints.Builder()
          .setRequiredNetworkType(NetworkType.CONNECTED)
          .build())
      .build()

  /** Whether a check that stored rides redraws the widget from the rows it stored. */
  fun redraws(answer: Answer): Boolean = answer.stored > 0

  /** Null is a failed call or an answer that does not parse. */
  fun read(json: String?): Answer? = try {
    json?.let { text ->
      val answer = JSONObject(text)
      val list = answer.optJSONArray("owed")
      val owed = (0 until (list?.length() ?: 0)).mapNotNull { i ->
        val entry = list!!.optJSONObject(i) ?: return@mapNotNull null
        val key = entry.optString("key")
        val title = entry.optString("title")
        if (key.isEmpty() || title.isEmpty()) null
        else Owed(
          key, title, entry.optString("body"),
          entry.optString("type").ifEmpty { null },
          entry.optBoolean("replace", false))
      }
      val token = if (answer.isNull("token")) null else answer.optString("token").ifEmpty { null }
      val noticeJson = answer.optJSONObject("notice")
      val notice = noticeJson?.let {
        val title = it.optString("title")
        if (title.isEmpty()) null else Notice(it.optString("key"), title, it.optString("body"))
      }
      Answer(answer.optString("outcome"), answer.optInt("stored"), token, owed, notice)
    }
  } catch (_: Exception) {
    null
  }

  /**
   * The token kept with the fingerprint of the key it was exchanged for. One kept for another key
   * belongs to whichever Garmin account that key opened, so it is never handed back.
   */
  fun keptToken(token: String?, keptFor: String?, garminKey: String): String? =
    if (token != null && keptFor != null && keptFor == keyFingerprint(garminKey)) token else null

  /**
   * Post each owed entry and confirm it only when the platform accepted the post, so an entry
   * refused for notifications being off stays owed and is offered again on the next check. Returns
   * how many were accepted.
   */
  fun postOwed(owed: List<Owed>, post: (Owed) -> Boolean, confirm: (Owed) -> Unit): Int {
    var accepted = 0
    for (entry in owed) {
      if (!post(entry)) continue
      confirm(entry)
      accepted++
    }
    return accepted
  }

  /** A digest of the key, so the store can tell keys apart without holding one. */
  fun keyFingerprint(garminKey: String): String =
    MessageDigest.getInstance("SHA-256").digest(garminKey.toByteArray(Charsets.UTF_8))
      .joinToString("") { "%02x".format(it) }
}

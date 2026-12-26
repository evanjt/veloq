package __PKG__.widget

import java.time.LocalDate
import java.time.format.TextStyle
import java.util.Locale

/** One planned entry as the engine worded it: its sport, its name and its time. */
data class PlanWidgetEntry(
  val sport: String,
  val name: String,
  /** The answering activity's time once one answered, else the start time; null with neither. */
  val time: String?,
) {
  /** The line a row draws: the name, then the time when there is one. */
  val line: String
    get() = listOfNotNull(name.ifEmpty { null }, time).joinToString(" · ")
}

/** One day of the plan the snapshot holds, keyed by the athlete's local date. */
data class PlanWidgetDay(
  /** `YYYY-MM-DD`, as the engine wrote it. */
  val date: String,
  /** The same day, whole days since 1970-01-01. */
  val epochDay: Long,
  val entries: List<PlanWidgetEntry>,
  /** Entries past the ones named. */
  val more: Int,
)

/** The snapshot's plan block: eight days from the day it was written, today first. */
data class PlanBlock(val days: List<PlanWidgetDay>)

/** What one row of the Plan widget draws. */
data class PlanRow(
  val date: String,
  /** Today, tomorrow, or the weekday's name. */
  val dayWord: String,
  /** The first entry, or null when the day holds none. */
  val first: PlanWidgetEntry?,
  /** The entries past the first, named and counted: drawn as "+N more". */
  val rest: Int,
  /** Whether the snapshot reaches this day; a day past its last is drawn with no line at all. */
  val known: Boolean,
  val url: String,
)

/** What a Plan widget draws at one size. */
data class PlanContent(val rows: List<PlanRow>, val demoLabel: String?)

/** The words a Plan widget needs before any snapshot can carry them, read from the platform. */
data class PlanWords(val today: String, val tomorrow: String, val locale: Locale)

/**
 * What the Plan widget draws, decided from the snapshot alone. It holds no Android type, so the
 * choices run on the JVM.
 *
 * The days are picked by the phone's own date, never by when the file was written, so a file
 * written on Thursday puts Friday first on Friday with no rewrite. A file with no plan, one whose
 * days have all passed, and one written before the plan block all draw the empty state.
 */
object PlanWidget {
  /** The Plan screen, where the empty state and a row with no day go. */
  const val TAB_URL = "veloq://plan"

  /** Rows a medium placement draws: today and the next two days. */
  const val MEDIUM_ROWS = 3

  /** Opens Plan on [date], whose day sheet then opens. */
  fun dayUrl(date: String): String = "$TAB_URL?day=$date"

  /** Narrow is Small and draws today alone; anything wider draws three days. */
  fun sizeFor(widthDp: Int, heightDp: Int): SummarySize =
    when {
      SummaryWidget.isShort(heightDp) -> SummarySize.SHORT
      widthDp < 200 -> SummarySize.SMALL
      else -> SummarySize.MEDIUM
    }

  /**
   * Null when the widget draws the empty state: no snapshot, an empty library, no plan block, or
   * no day in it that is the phone's today.
   */
  fun content(
    snap: WidgetSnapshot?,
    size: SummarySize,
    words: PlanWords,
    today: Long = LastActivityWidget.localToday(),
  ): PlanContent? {
    if (WidgetSnapshot.showsEmptyPrompt(snap)) return null
    val plan = snap?.plan ?: return null
    val start = plan.days.indexOfFirst { it.epochDay == today }
    if (start < 0) return null
    val count = if (size == SummarySize.MEDIUM || size == SummarySize.LARGE) MEDIUM_ROWS else 1
    val rows =
      (0 until count).map { offset ->
        val day = today + offset
        val held = plan.days.getOrNull(start + offset)
        val date = held?.date ?: LocalDate.ofEpochDay(day).toString()
        PlanRow(
          date = date,
          dayWord = dayWord(offset, day, words),
          first = held?.entries?.firstOrNull(),
          rest =
            if (held == null) 0 else (held.entries.size - 1).coerceAtLeast(0) + held.more,
          known = held != null,
          url = dayUrl(date),
        )
      }
    return PlanContent(rows = rows, demoLabel = snap.demoLabel)
  }

  /**
   * What a screen reader says for a row: the day, then the first entry and how many more, or
   * the empty words. A row past the file says the day alone.
   */
  fun spoken(row: PlanRow, nothing: String, more: (Int) -> String): String {
    if (!row.known) return row.dayWord
    val first = row.first ?: return "${row.dayWord}: $nothing"
    val tail = if (row.rest > 0) ", ${more(row.rest)}" else ""
    return "${row.dayWord}: ${first.line}$tail"
  }

  private fun dayWord(offset: Int, day: Long, words: PlanWords): String =
    when (offset) {
      0 -> words.today
      1 -> words.tomorrow
      else ->
        LocalDate.ofEpochDay(day).dayOfWeek.getDisplayName(TextStyle.FULL, words.locale).replaceFirstChar {
          it.titlecase(words.locale)
        }
    }

  /** A plan day's date as whole days since 1970-01-01, or null when it is not a date. */
  fun epochDayOf(date: String): Long? =
    try {
      LocalDate.parse(date).toEpochDay()
    } catch (_: Exception) {
      null
    }
}

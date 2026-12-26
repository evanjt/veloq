package __PKG__.widget

import android.content.Context
import android.view.View
import android.widget.RemoteViews
import __PKG__.R
import java.util.Locale

/**
 * Builds the RemoteViews for a Plan widget instance. [PlanWidget] decides which days a size draws;
 * this places them: the day, its first entry and how many more, a tap per row that opens Plan on
 * that day, and the demo label under a sample plan.
 *
 * Entry names and times are the engine's words, carried by the snapshot. The day words are drawn
 * here, since the day each row is changes at midnight with no new snapshot.
 */
object PlanWidgetRenderer {
  private class RowIds(val row: Int, val day: Int, val entry: Int, val more: Int)

  private val ROWS =
    arrayOf(
      RowIds(R.id.plan_row0, R.id.plan_day0, R.id.plan_entry0, R.id.plan_more0),
      RowIds(R.id.plan_row1, R.id.plan_day1, R.id.plan_entry1, R.id.plan_more1),
      RowIds(R.id.plan_row2, R.id.plan_day2, R.id.plan_entry2, R.id.plan_more2),
    )

  // Request codes 40 to 44, clear of the other widgets' taps.
  private const val TAP_BASE = 40

  fun render(
    context: Context,
    snap: WidgetSnapshot?,
    minWidthDp: Int,
    minHeightDp: Int,
  ): RemoteViews {
    val p = WidgetPalette(context)
    val size = PlanWidget.sizeFor(minWidthDp, minHeightDp)
    val medium = size == SummarySize.MEDIUM || size == SummarySize.LARGE
    val v = RemoteViews(context.packageName, if (medium) R.layout.widget_plan else R.layout.widget_plan_small)
    val rowCount = if (medium) ROWS.size else 1
    val words =
      PlanWords(
        today = context.getString(R.string.widget_plan_today),
        tomorrow = context.getString(R.string.widget_plan_tomorrow),
        locale = SnapshotAge.locale(snap?.locale, Locale.getDefault()),
      )
    val content = PlanWidget.content(snap, size, words)

    if (content == null) {
      // No library opens the app; a library with nothing to draw opens Plan.
      val url = if (WidgetSnapshot.showsEmptyPrompt(snap)) "veloq://" else PlanWidget.TAB_URL
      v.setOnClickPendingIntent(android.R.id.background, WidgetRenderer.deepLink(context, url, TAP_BASE))
      v.setViewVisibility(R.id.plan_message, View.VISIBLE)
      v.setTextViewText(R.id.plan_empty, context.getString(R.string.widget_open_app))
      v.setViewVisibility(R.id.plan_empty_hint, View.GONE)
      for (i in 0 until rowCount) v.setViewVisibility(ROWS[i].row, View.GONE)
      WidgetRenderer.bindUpdatedAt(p, v, R.id.plan_updated, null)
      return v
    }

    v.setOnClickPendingIntent(
      android.R.id.background, WidgetRenderer.deepLink(context, PlanWidget.TAB_URL, TAP_BASE))
    v.setViewVisibility(R.id.plan_message, View.GONE)
    val nothing = context.getString(R.string.widget_plan_empty)
    val more = { n: Int -> context.getString(R.string.widget_plan_more).replace("{{rest}}", n.toString()) }
    for (i in 0 until rowCount) {
      val ids = ROWS[i]
      val row = content.rows.getOrNull(i)
      if (row == null) {
        v.setViewVisibility(ids.row, View.INVISIBLE)
        continue
      }
      v.setViewVisibility(ids.row, View.VISIBLE)
      v.setTextViewText(ids.day, row.dayWord)
      val first = row.first
      v.setTextViewText(ids.entry, if (row.known) first?.line ?: nothing else "")
      p.textColor(
        v, ids.entry, if (first == null) R.color.widget_text_secondary else R.color.widget_text_primary)
      v.setInt(ids.entry, "setMaxLines", if (medium) 1 else 2)
      if (row.rest > 0) {
        v.setViewVisibility(ids.more, View.VISIBLE)
        v.setTextViewText(ids.more, more(row.rest))
      } else {
        v.setViewVisibility(ids.more, View.GONE)
      }
      // The row's three texts are one thing to a screen reader: the day and what it holds.
      v.setContentDescription(ids.row, PlanWidget.spoken(row, nothing, more))
      v.setOnClickPendingIntent(ids.row, WidgetRenderer.deepLink(context, row.url, TAP_BASE + 1 + i))
    }
    // Rows are read by the phone's date, so only a sample plan's label goes under them, never an age.
    WidgetRenderer.bindUpdatedAt(p, v, R.id.plan_updated, content.demoLabel?.let { snap })
    return v
  }
}

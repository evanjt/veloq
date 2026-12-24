package __PKG__.widget

import android.content.Context

/**
 * The placement one Summary widget was configured with, kept per widget id: its hero, its
 * sparkline setting, its supporting row and its fatigue setting, in the keys
 * [SummaryPlacementStore] lists.
 *
 * Nothing stored means the widget follows the app's summary card, so an athlete who dismisses
 * the picker, and every widget placed before it existed, keeps the card's own choice. Whether a
 * stored hero is still one the card offers is the model's to decide, against the snapshot.
 */
object SummaryWidgetChoice {
  private const val PREFS = "veloq_summary_widget"

  fun placementFor(context: Context, widgetId: Int): SummaryPlacement =
    SummaryPlacementStore.decode(prefs(context).all, widgetId)

  /** Each field left to follow the card is stored as nothing, so following is the absence of a choice. */
  fun put(context: Context, widgetId: Int, placement: SummaryPlacement) {
    val editor = prefs(context).edit()
    for (prefix in SummaryPlacementStore.PREFIXES) editor.remove(prefix + widgetId)
    for ((key, value) in SummaryPlacementStore.encode(widgetId, placement)) editor.putString(key, value)
    editor.apply()
  }

  /** The period choice every widget shares, or null where none was pressed. */
  fun periodFor(context: Context): PeriodChoice? = placementFor(context, 0).period

  /** A press moves every Summary widget to [period], held while the card stays on [cardAt]. */
  fun putPeriod(context: Context, period: String, cardAt: String) {
    prefs(context)
      .edit()
      .putString(SummaryPlacementStore.PERIOD, period)
      .putString(SummaryPlacementStore.PERIOD_CARD, cardAt)
      .apply()
  }

  /** A removed widget's choice is nobody's, and ids are reused. */
  fun forget(context: Context, widgetIds: IntArray) {
    val editor = prefs(context).edit()
    for (id in widgetIds) for (prefix in SummaryPlacementStore.PREFIXES) editor.remove(prefix + id)
    editor.apply()
  }

  /** A restored widget keeps its placement under its new id. */
  fun remap(context: Context, oldIds: IntArray, newIds: IntArray) {
    WidgetIdRemap.rewrite(prefs(context), SummaryPlacementStore.PREFIXES, oldIds, newIds)
  }

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
}

package __PKG__.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.icu.text.DisplayContext
import android.icu.text.RelativeDateTimeFormatter
import android.icu.util.ULocale
import android.net.Uri
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import androidx.core.content.res.ResourcesCompat
import __PKG__.R
import java.time.ZoneId
import java.util.Locale
import kotlin.math.roundToInt

/**
 * Builds the RemoteViews for a Summary widget instance from the snapshot. The layout, each plot's
 * height and the rows a box holds come from [SummaryWidget.geometry], so this only places them
 * and binds pre-formatted strings; no computation, no i18n. Each plot is drawn into an image at
 * exactly the height the size rule gives it and the layout wraps it, so nothing is stretched.
 * Dynamic colours come from the generated `widget_*` resources and go on through
 * [WidgetPalette], which carries the light and the dark value of each. Form values are coloured by
 * the snapshot's zone enum; the widget never derives TSB boundaries.
 *
 * The card opens Fitness; refresh queues native work, and record starts the last sport recorded.
 */
object WidgetRenderer {
  /** Where a tap on the Summary widget goes. */
  const val FITNESS_URL = "veloq://fitness"

  fun render(
    context: Context,
    snap: WidgetSnapshot?,
    minWidthDp: Int,
    minHeightDp: Int,
    placement: SummaryPlacement,
    widgetId: Int,
  ): RemoteViews {
    val p = WidgetPalette(context)
    if (snap == null || isEmpty(snap)) return renderEmptyPrompt(context, p)
    val card = SummaryWidget.card(snap, placement)
    val g = summaryGeometry(context, snap, card, minWidthDp, minHeightDp)
    val s = Summary(context, p, snap, card, g)
    val v =
      when (g.size) {
        SummarySize.SHORT -> s.short()
        SummarySize.SMALL -> if (g.actionsTop) s.squareLow() else s.square()
        SummarySize.MEDIUM -> if (g.actionsTop) s.wideFlat() else s.wide()
        SummarySize.LARGE -> if (g.across > 0) s.largeColumn() else s.large()
      }
    bindFitnessTap(context, v, widgetId)
    return v
  }

  /** The size rule's answer for one box, from the words this placement prints. */
  fun summaryGeometry(
    context: Context,
    snap: WidgetSnapshot,
    card: SummaryCard,
    widthDp: Int,
    heightDp: Int,
  ): SummaryGeometry {
    val age = ageLine(snap)
    val words =
      SummaryWidget.words(snap, card, age = age?.text.orEmpty(), stale = age?.text?.takeIf { age.stale })
    val ask = SummaryWidget.ask(snap, card, context.resources.configuration.fontScale)
    return SummaryWidget.geometry(widthDp, heightDp, ask, words)
  }

  /** One drawing of the Summary widget: the layout the size rule picks, bound from the snapshot. */
  private class Summary(
    val context: Context,
    val p: WidgetPalette,
    val snap: WidgetSnapshot,
    val card: SummaryCard,
    val g: SummaryGeometry,
  ) {
    val hero = SummaryWidget.hero(snap, card)
    val density = context.resources.displayMetrics.density
    val scale = context.resources.configuration.fontScale
    val limits = context.getString(R.string.widget_summary_plot_limits)

    fun short(): RemoteViews {
      val v = RemoteViews(context.packageName, R.layout.widget_short)
      headline(v)
      if (g.numberLineDp < SummaryWidget.LINE) {
        v.setTextViewTextSize(R.id.sum_value, TypedValue.COMPLEX_UNIT_DIP, 22f)
      }
      plot(v, SPARKLINE, SummaryWidget.chart(snap, card), g.plotWidthDp, g.plotDp)
      if (g.actions) bindRefresh(context, v, snap) else v.setViewVisibility(R.id.widget_refresh, View.GONE)
      return v
    }

    fun square(): RemoteViews {
      val v = RemoteViews(context.packageName, R.layout.widget_small)
      headline(v)
      plot(v, SPARKLINE, SummaryWidget.chart(snap, card), g.plotWidthDp, g.plotDp)
      span(v)
      formBlock(v, R.id.sum_form_side, R.id.sum_form_side_key, R.id.sum_form_side_name,
        R.id.sum_form_side_value, R.id.sum_form_side_zone, g.formBeside)
      formBlock(v, R.id.sum_form_under, R.id.sum_form_under_key, R.id.sum_form_under_name,
        R.id.sum_form_under_value, R.id.sum_form_under_zone, g.formUnder)
      fatigue(v, FAT_ROW, FATIGUE_PLOT, g.fatiguePlotWidthDp)
      val foot = g.fatigue == FatigueShown.FOOT
      v.setViewVisibility(R.id.sum_fat_foot, if (foot) View.VISIBLE else View.GONE)
      if (foot) {
        val fatigue = SummaryWidget.row(snap, card, "fatigue")
        v.setTextViewText(R.id.sum_fat_foot_label, fatigue?.label)
        v.setTextViewText(R.id.sum_fat_foot_value, fatigue?.value)
        bindKeyDot(p, v, R.id.sum_fat_foot_key, "fatigue")
      }
      if (g.ageUp) {
        bindUpdatedAt(p, v, R.id.sum_age_up, snap)
        v.setViewVisibility(R.id.small_updated, View.GONE)
      } else {
        bindUpdatedAt(p, v, R.id.small_updated, snap)
        v.setInt(R.id.small_updated, "setMaxLines", g.ageLines)
      }
      v.setViewVisibility(R.id.sum_actions, if (g.actions) View.VISIBLE else View.GONE)
      if (g.actions) {
        // The 48dp targets take the bottom padding, as the size rule's 40dp action row counts them.
        val side = context.resources.getDimensionPixelSize(R.dimen.widget_padding)
        val top = context.resources.getDimensionPixelSize(R.dimen.widget_gap)
        v.setViewPadding(android.R.id.background, side, top, side, 0)
        bindRefresh(context, v, snap)
        bindRecord(context, v, snap)
      }
      return v
    }

    /** Two cells wide and under 148 tall: refresh and the age beside the head, then the plot. */
    fun squareLow(): RemoteViews {
      val v = RemoteViews(context.packageName, R.layout.widget_small_low)
      headline(v)
      plot(v, SPARKLINE, SummaryWidget.chart(snap, card), g.plotWidthDp, g.plotDp)
      span(v)
      bindUpdatedAt(p, v, R.id.small_updated, snap)
      bindRefresh(context, v, snap)
      return v
    }

    fun wide(): RemoteViews {
      val v = RemoteViews(context.packageName, R.layout.widget_medium)
      headline(v)
      capLabel(v)
      v.setViewPadding(R.id.sum_left, 0, 0, px(g.gapDp.toFloat()), 0)
      plot(v, SPARKLINE, SummaryWidget.chart(snap, card), g.plotWidthDp, g.plotDp)
      span(v)
      fatigue(v, FAT_ROW, FATIGUE_PLOT, g.fatiguePlotWidthDp)
      rows(v, LIST_ROWS, g.rows)
      actions(v)
      return v
    }

    /** Wide with the plot hidden: the headline beside the actions, the list in two columns under them. */
    fun wideFlat(): RemoteViews {
      val v = RemoteViews(context.packageName, R.layout.widget_medium_flat)
      headline(v)
      rows(v, LIST_ROWS.take(3), g.rows)
      rows(v, RIGHT_ROWS, g.rowsRight)
      actions(v)
      return v
    }

    fun large(): RemoteViews {
      val v = RemoteViews(context.packageName, R.layout.widget_large)
      headline(v)
      capLabel(v)
      v.setViewPadding(R.id.sum_left, 0, 0, px(g.gapDp.toFloat()), 0)
      plot(v, SPARKLINE, SummaryWidget.chart(snap, card), g.plotWidthDp, g.plotDp)
      span(v)
      row(v, FAT_ROW, "fatigue", padded = false, big = false)
      fatigue(v, null, FATIGUE_PLOT, g.fatiguePlotWidthDp)
      bindLine(v, R.id.sum_fat_span, SummaryWidget.fatigueSpan(snap, card).takeIf { g.fatigue == FatigueShown.PLOT })
      rows(v, LIST_ROWS.take(SummaryWidget.SUPPORTING_MAX), (0 until g.figures).map { "fig$it" })
      v.setViewVisibility(R.id.sum_rule, if (g.figures > 0) View.VISIBLE else View.GONE)
      row(v, FORM_ROW, "form", padded = false, big = false)
      formChart(v)
      bindLine(v, R.id.sum_form_span, snap.chartSpans.form.takeIf { g.formChartDp > 0 })
      actions(v)
      return v
    }

    /** Under 300 wide: one column, refresh and record beside the headline, the figures in a grid. */
    fun largeColumn(): RemoteViews {
      val v = RemoteViews(context.packageName, R.layout.widget_large_column)
      headline(v)
      plot(v, SPARKLINE, SummaryWidget.chart(snap, card), g.plotWidthDp, g.plotDp)
      span(v)
      val cells = listOfNotNull(SummaryWidget.row(snap, card, "fatigue")) +
        (0 until g.figures).mapNotNull { SummaryWidget.row(snap, card, "fig$it", g.size) }
      v.removeAllViews(R.id.sum_cells)
      for (line in cells.chunked(g.across.coerceAtLeast(1))) {
        val row = RemoteViews(context.packageName, R.layout.widget_summary_cell_row)
        for (entry in line) row.addView(R.id.sum_cell_row, cell(entry))
        repeat(g.across - line.size) {
          row.addView(R.id.sum_cell_row, RemoteViews(context.packageName, R.layout.widget_summary_cell).apply {
            setViewVisibility(R.id.sum_cell, View.INVISIBLE)
          })
        }
        v.addView(R.id.sum_cells, row)
      }
      val form = SummaryWidget.row(snap, card, "form")
      v.setTextViewText(R.id.sum_form_name, form?.label)
      v.setTextViewText(R.id.sum_form_value, form?.value)
      bindKeyDot(p, v, R.id.sum_form_key, SummaryWidget.keyTone("formZone", snap.form.zone))
      bindLine(v, R.id.sum_form_zone, snap.formZoneLabel)
      bindLine(v, R.id.sum_form_span, snap.chartSpans.form)
      v.setContentDescription(R.id.sum_form_head, form?.spokenOrPlain())
      formChart(v)
      bindUpdatedAt(p, v, R.id.sum_updated, snap)
      bindRefresh(context, v, snap)
      bindRecord(context, v, snap)
      return v
    }

    private fun cell(entry: SummaryEntry): RemoteViews {
      val c = RemoteViews(context.packageName, R.layout.widget_summary_cell)
      c.setTextViewText(R.id.sum_cell_label, entry.label)
      bindKeyDot(p, c, R.id.sum_cell_key, SummaryWidget.keyTone(entry.colorKey, snap.form.zone))
      c.setTextViewText(R.id.sum_cell_value, entry.value)
      p.textColor(c, R.id.sum_cell_value, R.color.widget_text_primary)
      if (entry.id in TRAINING_LOAD) {
        c.setViewVisibility(R.id.sum_cell_arrow, View.GONE)
      } else {
        c.setViewVisibility(R.id.sum_cell_arrow, View.VISIBLE)
        c.setTextViewText(R.id.sum_cell_arrow, SummaryWidget.trendArrow(entry.trendDir))
        p.textColor(c, R.id.sum_cell_arrow, trendColor(entry.verdict))
      }
      c.setContentDescription(R.id.sum_cell, entry.spokenOrPlain())
      return c
    }

    /**
     * The name on its own line, the number, and the change: short beside the number with its
     * period under it, or in full words, as the size rule placed it. No change on a snapshot that
     * carries none, and no arrow.
     */
    private fun headline(v: RemoteViews) {
      v.setTextViewText(R.id.sum_label, hero.name)
      bindKeyDot(p, v, R.id.sum_key, SummaryWidget.keyTone(hero.colorKey, snap.form.zone))
      v.setTextViewText(R.id.sum_value, hero.value)
      p.textColor(v, R.id.sum_value, R.color.widget_text_primary)
      v.setContentDescription(R.id.sum_hero, SummaryWidget.heroSpoken(snap, card, limits))
      val pair = hero.change != null && g.changeBeside
      v.setViewVisibility(R.id.sum_pair, if (pair) View.VISIBLE else View.GONE)
      if (pair) {
        v.setTextViewText(R.id.sum_change, hero.change)
        p.textColor(v, R.id.sum_change, R.color.widget_text_primary)
        bindLine(v, R.id.sum_period, hero.period.takeIf { g.period })
      }
      if (g.size != SummarySize.SHORT) {
        bindLine(v, R.id.sum_change_words, hero.words.takeIf { !pair })
      }
    }

    /**
     * Keeps the name within the plot's width over it, less the key and the span beside it, so a
     * long name ellipsises rather than widening the left half.
     */
    private fun capLabel(v: RemoteViews) {
      val span = hero.spanNearPlot?.takeIf { g.plotDp > 0 }
      val spanDp = span?.let { SummaryWidget.textWidth(it, 10f * scale) + 8f } ?: 0f
      v.setInt(R.id.sum_label, "setMaxWidth", px((g.plotWidthDp - 10f - spanDp).coerceAtLeast(0f)))
    }

    /** The plot's span near it, where the snapshot carries no change to say its period. */
    private fun span(v: RemoteViews) {
      bindLine(v, R.id.sum_span, hero.spanNearPlot.takeIf { g.plotDp > 0 })
    }

    private fun actions(v: RemoteViews) {
      bindUpdatedAt(p, v, R.id.sum_updated, snap)
      bindRefresh(context, v, snap)
      bindRecord(context, v, snap)
    }

    /** Fatigue's label row and its own plot, as the size rule draws it. */
    private fun fatigue(v: RemoteViews, label: RowIds?, target: PlotView, widthDp: Int) {
      val shown = g.fatigue == FatigueShown.PLOT || g.fatigue == FatigueShown.ROW
      if (label != null) {
        if (shown) row(v, label, "fatigue", padded = false, big = false)
        else v.setViewVisibility(label.root, View.GONE)
      }
      val chart = if (g.fatigue == FatigueShown.PLOT) SummaryWidget.fatigueChart(snap, card.period) else SummaryChart.None
      plot(v, target, chart, widthDp, g.fatiguePlotDp)
    }

    private fun formChart(v: RemoteViews) {
      val chart = SummaryWidget.formZones(snap)?.let { SummaryChart.Zones(it) } ?: SummaryChart.None
      plot(v, FORM_ZONES, chart, g.formChartWidthDp, g.formChartDp)
    }

    private fun formBlock(v: RemoteViews, root: Int, key: Int, name: Int, value: Int, zone: Int, shown: Boolean) {
      v.setViewVisibility(root, if (shown) View.VISIBLE else View.GONE)
      if (!shown) return
      val form = SummaryWidget.row(snap, card, "form")
      bindKeyDot(p, v, key, SummaryWidget.keyTone("formZone", snap.form.zone))
      v.setTextViewText(name, form?.label)
      v.setTextViewText(value, form?.value)
      p.textColor(v, value, R.color.widget_text_primary)
      bindLine(v, zone, snap.formZoneLabel)
      v.setContentDescription(root, form?.spokenOrPlain())
    }

    private fun rows(v: RemoteViews, slots: List<RowIds>, ids: List<String>) {
      for ((i, slot) in slots.withIndex()) {
        val id = ids.getOrNull(i)
        if (id == null) v.setViewVisibility(slot.root, View.GONE) else row(v, slot, id)
      }
    }

    /**
     * One row of a list: the key dot, the name with form's zone under it, the value, and beside a
     * chosen figure its arrow. List rows are padded to the height the size rule gives them, and a
     * head row over a plot keeps one plain line.
     */
    private fun row(v: RemoteViews, ids: RowIds, id: String, padded: Boolean = true, big: Boolean = g.bigRows) {
      val entry = SummaryWidget.row(snap, card, id, g.size)
      if (entry == null) {
        v.setViewVisibility(ids.root, View.GONE)
        return
      }
      v.setViewVisibility(ids.root, View.VISIBLE)
      v.setTextViewText(ids.label, entry.label)
      bindKeyDot(p, v, ids.key, SummaryWidget.keyTone(entry.colorKey, snap.form.zone))
      v.setTextViewText(ids.value, entry.value)
      p.textColor(v, ids.value, R.color.widget_text_primary)
      v.setTextViewTextSize(ids.value, TypedValue.COMPLEX_UNIT_SP, if (big) 18f else 11f)
      val zoned = id == "form"
      bindLine(v, ids.zone, snap.formZoneLabel.takeIf { zoned })
      val figure = id !in TRAINING_LOAD
      v.setViewVisibility(ids.arrow, if (figure) View.VISIBLE else View.GONE)
      if (figure) {
        v.setTextViewText(ids.arrow, SummaryWidget.trendArrow(entry.trendDir))
        v.setTextViewTextSize(ids.arrow, TypedValue.COMPLEX_UNIT_SP, if (big) 12f else 10f)
        p.textColor(v, ids.arrow, trendColor(entry.verdict))
      }
      val line = if (big) 24.6f else 15f * scale
      val pad = if (padded && !zoned && g.rowDp > line) px((g.rowDp - line) / 2f) else 0
      v.setViewPadding(ids.root, 0, pad, 0, pad)
      v.setContentDescription(ids.root, entry.spokenOrPlain())
    }

    /**
     * A plot drawn into an image at exactly [heightDp], which the layout wraps, so nothing is
     * stretched. A plot with no room or no data is hidden.
     */
    private fun plot(v: RemoteViews, target: PlotView, chart: SummaryChart, widthDp: Int, heightDp: Int) {
      val viewId = target.view
      if (chart == SummaryChart.None || widthDp <= 0 || heightDp <= 0) {
        v.setViewVisibility(target.box, View.GONE)
        return
      }
      val w = px(widthDp.toFloat())
      val h = px(heightDp.toFloat())
      val label = axisLabelPx(context)
      val primary = p.color(R.color.widget_primary)
      p.bitmap(v, viewId) { dark ->
        val colors = chartColors(context, p, dark)
        when (chart) {
          is SummaryChart.Line -> {
            val line =
              when (chart.measure) {
                "hrv" -> primary.pick(dark)
                "fatigue" -> colors.fatigue
                else -> colors.fitness
              }
            FitnessChart.lineBitmap(
              chart.values, chart.scale, line, w, h, density, label, colors,
              dashed = chart.measure == "fatigue")
          }
          is SummaryChart.Zones -> FitnessChart.formZonesBitmap(chart.chart, w, h, density, label, zoneColors(context, p, dark))
          SummaryChart.None -> FitnessChart.lineBitmap(emptyList(), PlotScale(0, 1, null), 0, w, h, density, label, colors)
        }
      }
      v.setContentDescription(
        target.view,
        when (chart) {
          is SummaryChart.Line ->
            SummaryWidget.plotSpoken(snap.metricLabels[chart.measure] ?: chart.measure, chart.scale, limits)
          else -> snap.chartLabels.form
        })
      v.setViewVisibility(target.box, View.VISIBLE)
      if (target === SPARKLINE) periodButton(v)
    }

    /** The period button over the headline's plot, where the plot has room for its 48dp target. */
    private fun periodButton(v: RemoteViews) {
      val button = SummaryWidget.periodButton(snap, card, g)
      if (button == null) {
        v.setViewVisibility(R.id.sum_period_button, View.GONE)
        return
      }
      v.setTextViewText(R.id.sum_period_button, button.label)
      v.setContentDescription(
        R.id.sum_period_button, context.getString(R.string.widget_summary_period).replace("{{period}}", button.spoken))
      v.setOnClickPendingIntent(
        R.id.sum_period_button,
        PendingIntent.getBroadcast(
          context, 41,
          Intent(context, VeloqWidgetProvider::class.java).setAction(VeloqWidgetProvider.ACTION_PERIOD),
          PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
      v.setViewVisibility(R.id.sum_period_button, View.VISIBLE)
    }

    private fun px(dp: Float): Int = (dp * density).roundToInt()
  }

  /** The record button beside refresh, on the sizes the size rule gives actions. */
  private fun bindRecord(context: Context, v: RemoteViews, snap: WidgetSnapshot) {
    v.setViewVisibility(R.id.sum_record, View.VISIBLE)
    v.setOnClickPendingIntent(R.id.sum_record, recordIntent(context, snap))
    v.setContentDescription(R.id.sum_record, snap.recordLabel)
  }

  /** A plot's image in a layout. */
  private class PlotView(val view: Int, val box: Int)

  private val SPARKLINE = PlotView(R.id.sum_sparkline, R.id.sum_plot_box)
  private val FATIGUE_PLOT = PlotView(R.id.sum_fatigue_plot, R.id.sum_fatigue_plot)
  private val FORM_ZONES = PlotView(R.id.sum_form_zones, R.id.sum_form_zones)

  /** The ids of one list row in a layout. */
  private class RowIds(val root: Int, val key: Int, val label: Int, val zone: Int, val value: Int, val arrow: Int)

  private val TRAINING_LOAD = setOf("fitness", "fatigue", "form")

  private val FAT_ROW =
    RowIds(R.id.sum_fat, R.id.sum_fat_key, R.id.sum_fat_label, R.id.sum_fat_zone, R.id.sum_fat_value,
      R.id.sum_fat_arrow)

  private val FORM_ROW =
    RowIds(R.id.sum_form_row, R.id.sum_form_row_key, R.id.sum_form_row_label, R.id.sum_form_row_zone,
      R.id.sum_form_row_value, R.id.sum_form_row_arrow)

  private val LIST_ROWS =
    listOf(
      RowIds(R.id.sum_row0, R.id.sum_row0_key, R.id.sum_row0_label, R.id.sum_row0_zone, R.id.sum_row0_value, R.id.sum_row0_arrow),
      RowIds(R.id.sum_row1, R.id.sum_row1_key, R.id.sum_row1_label, R.id.sum_row1_zone, R.id.sum_row1_value, R.id.sum_row1_arrow),
      RowIds(R.id.sum_row2, R.id.sum_row2_key, R.id.sum_row2_label, R.id.sum_row2_zone, R.id.sum_row2_value, R.id.sum_row2_arrow),
      RowIds(R.id.sum_row3, R.id.sum_row3_key, R.id.sum_row3_label, R.id.sum_row3_zone, R.id.sum_row3_value, R.id.sum_row3_arrow),
      RowIds(R.id.sum_row4, R.id.sum_row4_key, R.id.sum_row4_label, R.id.sum_row4_zone, R.id.sum_row4_value, R.id.sum_row4_arrow),
      RowIds(R.id.sum_row5, R.id.sum_row5_key, R.id.sum_row5_label, R.id.sum_row5_zone, R.id.sum_row5_value, R.id.sum_row5_arrow),
    )

  private val RIGHT_ROWS =
    listOf(
      RowIds(R.id.sum_rowr0, R.id.sum_rowr0_key, R.id.sum_rowr0_label, R.id.sum_rowr0_zone, R.id.sum_rowr0_value, R.id.sum_rowr0_arrow),
      RowIds(R.id.sum_rowr1, R.id.sum_rowr1_key, R.id.sum_rowr1_label, R.id.sum_rowr1_zone, R.id.sum_rowr1_value, R.id.sum_rowr1_arrow),
      RowIds(R.id.sum_rowr2, R.id.sum_rowr2_key, R.id.sum_rowr2_label, R.id.sum_rowr2_zone, R.id.sum_rowr2_value, R.id.sum_rowr2_arrow),
    )

  /** The age line's words and whether they are stale, or null where the line is hidden. */
  internal class AgeLine(val text: String, val stale: Boolean)

  /**
   * How old the numbers are, as the system phrases it.
   *
   * The widget is stale exactly for the athlete whose app has not run, and the
   * numbers on it give no clue how old they are. The line is computed at render
   * rather than carried in the payload: a pre-formatted "just now" written at
   * save time would still say "just now" a day later.
   *
   * It counts from [SnapshotAge.reference]: the last sync on a snapshot redrawn
   * from stored rows after a pull that did not land, which then leads with the
   * words that say so, else the write time. A snapshot with neither hides the
   * line, or shows those words alone, rather than saying 1970.
   *
   * Past [SnapshotAge.STALE_AFTER_SECONDS] the line is amber and names the time
   * it counts from. [VeloqWidgetProvider] keeps it true between snapshots by
   * asking for a redraw on a schedule, since nothing else redraws a widget whose
   * app is not running.
   */
  internal fun bindUpdatedAt(p: WidgetPalette, v: RemoteViews, id: Int, snap: WidgetSnapshot?) {
    val line = ageLine(snap)
    if (line == null) {
      v.setViewVisibility(id, View.GONE)
      return
    }
    v.setViewVisibility(id, View.VISIBLE)
    v.setTextViewText(id, line.text)
    p.textColor(v, id, if (line.stale) R.color.widget_warning else R.color.widget_text_secondary)
  }

  /** The words [bindUpdatedAt] draws, which the Summary size rule also measures. */
  internal fun ageLine(snap: WidgetSnapshot?): AgeLine? {
    // A sample library has no age to report: it is composed afresh for every
    // write, so the slot carries the words that say it is not the athlete's own.
    snap?.demoLabel?.let { return AgeLine(it, stale = false) }
    val asOf = snap?.dataAsOfLabel
    val seconds = SnapshotAge.reference(snap) ?: return asOf?.let { AgeLine(it, stale = false) }
    val now = System.currentTimeMillis()
    val stale = SnapshotAge.isStale(seconds, now)
    val locale = SnapshotAge.locale(snap?.locale, Locale.getDefault())
    val age =
      if (stale) {
        SnapshotAge.absolute(seconds, ZoneId.systemDefault(), locale)
      } else {
        relativeAge(SnapshotAge.span(seconds, now), locale)
      }
    return AgeLine(if (asOf == null) age else "$asOf · $age", stale)
  }

  /** "now" or "5 min. ago" in the snapshot's language, which the platform's relative span cannot take. */
  private fun relativeAge(span: SnapshotAge.Span, locale: Locale): String {
    val formatter =
      RelativeDateTimeFormatter.getInstance(
        ULocale.forLocale(locale), null, RelativeDateTimeFormatter.Style.SHORT,
        DisplayContext.CAPITALIZATION_NONE)
    return when (span.unit) {
      SnapshotAge.AgeUnit.NOW ->
        formatter.format(
          RelativeDateTimeFormatter.Direction.PLAIN, RelativeDateTimeFormatter.AbsoluteUnit.NOW)
      SnapshotAge.AgeUnit.MINUTES ->
        formatter.format(
          span.count.toDouble(), RelativeDateTimeFormatter.Direction.LAST,
          RelativeDateTimeFormatter.RelativeUnit.MINUTES)
      SnapshotAge.AgeUnit.HOURS ->
        formatter.format(
          span.count.toDouble(), RelativeDateTimeFormatter.Direction.LAST,
          RelativeDateTimeFormatter.RelativeUnit.HOURS)
    }
  }

  /**
   * The age and the action share a row; the action keeps a full finger-sized target. While a
   * refresh runs, a progress indicator stands in for the symbol.
   */
  internal fun bindRefresh(context: Context, v: RemoteViews, snap: WidgetSnapshot?) {
    val hasLibrary = snap != null && !snap.emptyLibrary && snap.demoLabel == null
    if (!hasLibrary || !com.veloq.NativeWidgetSnapshot.offersRefresh(context, hasLibrary)) {
      v.setViewVisibility(R.id.widget_refresh, View.GONE)
      return
    }
    v.setViewVisibility(R.id.widget_refresh, View.VISIBLE)
    val busy = com.veloq.NativeWidgetSnapshot.isBusy(context)
    v.setViewVisibility(R.id.widget_refresh_icon, if (busy) View.GONE else View.VISIBLE)
    v.setViewVisibility(R.id.widget_refresh_busy, if (busy) View.VISIBLE else View.GONE)
    v.setContentDescription(
      R.id.widget_refresh,
      if (busy) snap?.refreshingLabel ?: context.getString(R.string.widget_refreshing)
      else snap?.refreshLabel ?: context.getString(R.string.widget_refresh))
    v.setOnClickPendingIntent(
      R.id.widget_refresh,
      PendingIntent.getBroadcast(
        context, 40,
        Intent(context, VeloqWidgetProvider::class.java).setAction(VeloqWidgetProvider.ACTION_REFRESH),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
  }

  // ---- latest activity widget ---------------------------------------------------

  /**
   * A text card nudging into the app, the same wording as iOS. It shows before
   * any snapshot exists, so its text is the generated string resources rather
   * than the snapshot's.
   */
  private fun renderEmptyPrompt(
    context: Context,
    p: WidgetPalette,
    layout: Int = R.layout.widget_activity_small,
  ): RemoteViews {
    val v = RemoteViews(context.packageName, layout)
    v.setViewVisibility(R.id.act_name, View.VISIBLE)
    v.setTextViewText(R.id.act_name, context.getString(R.string.widget_open_app))
    p.textColor(v, R.id.act_name, R.color.widget_text_primary)
    v.setViewVisibility(R.id.act_sub, View.VISIBLE)
    v.setTextViewText(R.id.act_sub, context.getString(R.string.widget_to_see_training))
    v.setViewVisibility(R.id.act_preview, View.GONE)
    v.setViewVisibility(R.id.act_pr, View.GONE)
    v.setOnClickPendingIntent(android.R.id.background, deepLink(context, "veloq://", 3))
    return v
  }

  private fun isEmpty(snap: WidgetSnapshot?): Boolean = WidgetSnapshot.showsEmptyPrompt(snap)

  /**
   * The Last activity widget. [LastActivityWidget] decides which lines a size has room for; this
   * places them, scales the route to the half it is drawn in, and paints the attempt dots.
   */
  fun renderActivity(
    context: Context,
    snap: WidgetSnapshot?,
    minWidthDp: Int,
    minHeightDp: Int,
  ): RemoteViews {
    val p = WidgetPalette(context)
    val size = LastActivityWidget.sizeFor(minWidthDp, minHeightDp)
    val narrow = size == SummarySize.SHORT || size == SummarySize.SMALL
    val layout = if (narrow) R.layout.widget_activity_small else R.layout.widget_activity_medium
    val content = snap?.let { LastActivityWidget.content(it, size) }
    val latest = snap?.latest
    if (snap == null || content == null || latest == null) {
      return renderEmptyPrompt(context, p, layout)
    }

    val v = RemoteViews(context.packageName, layout)
    val d = context.resources.displayMetrics.density
    val tint = tintOrDefault(p, latest.tintHex)

    // The name is text, so it is primary text; the sport is said by the key dot beside it.
    bindLine(v, R.id.act_name, content.name)
    p.textColor(v, R.id.act_name, R.color.widget_text_primary)
    v.setViewVisibility(R.id.act_sport, if (content.name != null) View.VISIBLE else View.GONE)
    p.colorFilter(v, R.id.act_sport, tint)
    // The tall size has the rows for a long name to wrap into rather than be cut short.
    v.setInt(R.id.act_name, "setMaxLines", if (size == SummarySize.LARGE) 4 else 2)
    v.setViewVisibility(
      R.id.act_pr, if (content.isPr && content.name != null) View.VISIBLE else View.GONE)
    v.setContentDescription(R.id.act_pr, latest.prLabel)
    bindLine(v, R.id.act_label, content.heroLabel)
    bindLine(v, R.id.act_hero, content.hero)
    bindLine(v, R.id.act_detail, content.detail)
    bindLine(v, R.id.act_sub, content.figures)
    bindLine(v, R.id.act_prs, content.sectionPrs)
    bindLine(v, R.id.act_load, content.load)
    bindLine(v, R.id.act_date, content.date)
    bindLine(v, R.id.act_demo, snap.demoLabel.takeUnless { size == SummarySize.SHORT })
    bindFormChange(p, v, content.form)

    val columnDp = if (narrow) minWidthDp - 16 else (minWidthDp - 40) / 2
    if (content.dots.isEmpty()) {
      v.setViewVisibility(R.id.act_dots, View.GONE)
    } else {
      val earlier = p.color(R.color.widget_text_secondary)
      val record = p.color(R.color.widget_gold)
      val reticle = p.color(R.color.widget_text_primary)
      p.bitmap(v, R.id.act_dots) { dark ->
        AttemptDotsBitmap.render(
          content.dots,
          (columnDp.coerceAtLeast(40) * d).roundToInt(),
          (10 * d).roundToInt(),
          AttemptDotsBitmap.Colors(earlier.pick(dark), record.pick(dark), reticle.pick(dark)))
      }
      v.setViewVisibility(R.id.act_dots, View.VISIBLE)
    }

    val preview = latest.routePreview
    if (!content.showsRoute || preview == null) {
      v.setViewVisibility(R.id.act_preview, View.GONE)
    } else {
      val heightDp = (if (minHeightDp > 0) minHeightDp else 110) - 16
      p.bitmap(v, R.id.act_preview) { dark ->
        RoutePreviewBitmap.render(
          preview,
          (columnDp.coerceAtLeast(60) * d).roundToInt(),
          (heightDp.coerceAtLeast(60) * d).roundToInt(),
          tint.pick(dark))
      }
      v.setContentDescription(R.id.act_preview, latest.routeLabel)
      v.setViewVisibility(R.id.act_preview, View.VISIBLE)
    }

    val url = latest.activityId?.let { "veloq://activity/$it" } ?: "veloq://"
    v.setOnClickPendingIntent(android.R.id.background, deepLink(context, url, 3))
    return v
  }

  /** A line of text, or nothing at all when there is none. */
  private fun bindLine(v: RemoteViews, id: Int, text: String?) {
    if (text.isNullOrEmpty()) {
      v.setViewVisibility(id, View.GONE)
    } else {
      v.setViewVisibility(id, View.VISIBLE)
      v.setTextViewText(id, text)
    }
  }

  /**
   * Form before and after, each side primary text beside a dot in the fill of its zone, with the
   * zones in words under the figures. The row's description says the zones too, since the dots
   * say them by colour alone.
   */
  private fun bindFormChange(p: WidgetPalette, v: RemoteViews, form: FormChange?) {
    if (form == null) {
      v.setViewVisibility(R.id.act_form, View.GONE)
      return
    }
    v.setViewVisibility(R.id.act_form, View.VISIBLE)
    v.setContentDescription(R.id.act_form, form.spoken)
    v.setTextViewText(R.id.act_form_label, form.label)
    v.setTextViewText(R.id.act_form_arrow, "→")
    bindKeyDot(p, v, R.id.act_form_before_key, SummaryWidget.keyTone("formZone", form.beforeZone))
    v.setTextViewText(R.id.act_form_before, form.before)
    bindKeyDot(p, v, R.id.act_form_after_key, SummaryWidget.keyTone("formZone", form.afterZone))
    v.setTextViewText(R.id.act_form_after, form.after)
    bindLine(v, R.id.act_form_zone, form.zoneLine)
  }

  // ---- intents ------------------------------------------------------------------

  /**
   * A tap on record starts the ride, so it takes the deep link the snapshot
   * carries for the most recent sport. The picker is the fallback and nothing
   * else: with no sport known there is no recording screen to open.
   */
  const val RECORD_PICKER_URL = "veloq://record"

  fun recordUrl(snap: WidgetSnapshot?): String =
    snap?.launcherShortcuts?.firstOrNull()?.url ?: RECORD_PICKER_URL

  fun recordIntent(context: Context, snap: WidgetSnapshot?): PendingIntent =
    deepLink(context, recordUrl(snap), 0)

  internal fun deepLink(context: Context, url: String, requestCode: Int): PendingIntent {
    val intent =
      Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
        `package` = context.packageName
      }
    // The record URL follows the last sport, so a cached intent for one request
    // code has to be rewritten rather than handed back with its old data.
    return PendingIntent.getActivity(
      context, requestCode, intent,
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }

  /** The card surface opens Fitness; an instance the host has not numbered yet gets no tap. */
  private fun bindFitnessTap(context: Context, v: RemoteViews, widgetId: Int) {
    if (widgetId == AppWidgetManager.INVALID_APPWIDGET_ID) return
    v.setOnClickPendingIntent(android.R.id.background, deepLink(context, FITNESS_URL, 4))
  }

  // ---- shared binding helpers -------------------------------------------------

  private fun chartColors(context: Context, p: WidgetPalette, dark: Boolean) =
    FitnessChart.ChartColors(
      fitness = p.color(R.color.widget_chart_fitness).pick(dark),
      fatigue = p.color(R.color.widget_chart_fatigue).pick(dark),
      fatigueDashDp = fatigueDashDp(context),
      axisText = p.color(R.color.widget_text_secondary).pick(dark),
      grid = p.color(R.color.widget_border).pick(dark),
      labelFace = chartLabelFace(context),
    )

  private fun zoneColors(context: Context, p: WidgetPalette, dark: Boolean) =
    FitnessChart.ZoneColors(
      zones =
        mapOf(
          "highRisk" to p.color(R.color.widget_form_high_risk).pick(dark),
          "optimal" to p.color(R.color.widget_form_optimal).pick(dark),
          "greyZone" to p.color(R.color.widget_form_grey_zone).pick(dark),
          "fresh" to p.color(R.color.widget_form_fresh).pick(dark),
          "transition" to p.color(R.color.widget_form_transition).pick(dark),
        ),
      bandOpacity = floatDimen(context, R.dimen.widget_chart_band_opacity),
      line = p.color(R.color.widget_text_primary).pick(dark),
      axisText = p.color(R.color.widget_text_secondary).pick(dark),
      labelFace = chartLabelFace(context),
    )

  /**
   * A chart's axis labels in the face the layouts name for every label. A bitmap draws in the
   * default face unless its paint is given one, and a face that cannot be read draws the default.
   */
  private fun chartLabelFace(context: Context): Typeface =
    ResourcesCompat.getFont(context, R.font.widget_manrope) ?: Typeface.DEFAULT

  /** The fatigue line's on and off lengths in dp, the ones its legend mark is dashed by. */
  private fun fatigueDashDp(context: Context): List<Float> =
    listOf(R.dimen.widget_chart_fatigue_dash_on, R.dimen.widget_chart_fatigue_dash_off).map {
      val value = TypedValue()
      context.resources.getValue(it, value, true)
      TypedValue.complexToFloat(value.data)
    }

  private fun floatDimen(context: Context, id: Int): Float {
    val value = TypedValue()
    context.resources.getValue(id, value, true)
    return value.float
  }

  /** A chart's axis labels at the caption size and the reader's font scale, up to the cap. */
  private fun axisLabelPx(context: Context): Float {
    val res = context.resources
    val value = TypedValue()
    res.getValue(R.dimen.widget_text_caption, value, true)
    val caption = TypedValue.complexToFloat(value.data)
    res.getValue(R.dimen.widget_text_scale_max, value, true)
    return ChartText.axisLabelPx(
      caption, res.displayMetrics.density, res.configuration.fontScale, value.float)
  }

  // ---- formatting -------------------------------------------------------------

  /** Coloured by the judgement the app made, never by the direction the number went. */
  private fun trendColor(verdict: String): Int =
    when (verdict) {
      "improved" -> R.color.widget_trend_up
      "declined" -> R.color.widget_trend_down
      else -> R.color.widget_trend_flat
    }

  /** The key dot beside a value, in its measure's colour, or hidden when it has none. */
  private fun bindKeyDot(p: WidgetPalette, v: RemoteViews, id: Int, tone: String?) {
    val color = tone?.let { keyColor(it) }
    if (color == null) {
      v.setViewVisibility(id, View.GONE)
      return
    }
    v.setViewVisibility(id, View.VISIBLE)
    p.colorFilter(v, id, p.color(color))
  }

  private fun keyColor(tone: String): Int? =
    when (tone) {
      "blue" -> R.color.widget_blue
      "fatigue" -> R.color.widget_fatigue
      "highRisk" -> R.color.widget_form_high_risk
      "optimal" -> R.color.widget_form_optimal
      "greyZone" -> R.color.widget_form_grey_zone
      "fresh" -> R.color.widget_form_fresh
      "transition" -> R.color.widget_form_transition
      else -> null
    }

  /** An activity's own colour, the same in both themes; an unreadable one is the text colour. */
  private fun tintOrDefault(p: WidgetPalette, hex: String): ThemedColor =
    try {
      ThemedColor.fixed(Color.parseColor(hex))
    } catch (_: Exception) {
      p.color(R.color.widget_text_primary)
    }
}

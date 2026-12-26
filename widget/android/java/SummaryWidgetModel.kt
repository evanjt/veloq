package __PKG__.widget

import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * The layouts the Summary widget draws: one row tall, the square, the wide row of a plot beside a
 * list, and the large card. Medium is the wide one.
 */
enum class SummarySize {
  SHORT,
  SMALL,
  MEDIUM,
  LARGE,
}

/** What a plot image draws. */
sealed class SummaryChart {
  object None : SummaryChart()

  /** One measure's line between the limits of [scale], with no fill. */
  data class Line(val measure: String, val values: List<Float>, val scale: PlotScale) : SummaryChart()

  /** Form over its zones, the plot a form headline draws. */
  data class Zones(val chart: FormZoneChart) : SummaryChart()
}

/**
 * The headline as every size draws it: its name on a line of its own, its value, and its change
 * over the plot's days in the snapshot's words. A snapshot written before the change words has no
 * change, and its plot's span is printed near the plot instead. There is no arrow: the change over
 * the plot's days took the place of the day-to-day one.
 */
data class SummaryHero(
  val id: String,
  /** The name, and for form the zone it sits in: "Form · Grey zone". */
  val name: String,
  val value: String,
  val colorKey: String,
  /** "+6", or null where the snapshot carries no change. */
  val change: String?,
  /** "+6 in 30 days", the change with its period on one line. */
  val words: String?,
  /** "30 days", printed under the short change. */
  val period: String?,
  /** "30 days", printed near the plot where the snapshot carries no change. */
  val spanNearPlot: String?,
  /** The change as a screen reader says it. */
  val spoken: String?,
)

/** The words drawn over the form chart: its name, the zone the latest day sits in, its span. */
data class FormChartCaption(val title: String, val zone: String?, val span: String?)

/** One form zone of the large chart: where it starts and ends in the chart's unit. */
data class FormBand(val zone: String, val from: Float, val to: Float)

/**
 * Form over its five zones: the bands run from the chart's floor to its ceiling, which hold every
 * value and every zone, so a run of days inside one zone still shows the rest.
 */
data class FormZoneChart(
  val values: List<Float?>,
  val bands: List<FormBand>,
  val min: Float,
  val max: Float,
)

/**
 * What one placed widget was configured with. Every field unset follows the app's card, so a
 * widget placed before the picker existed, and one whose picker was dismissed, keeps the card.
 */
data class SummaryPlacement(
  /** A hero id from the card's list, or null to follow the card. */
  val hero: String? = null,
  /** True shows the hero's chart, false hides it, null follows the card. */
  val sparkline: Boolean? = null,
  /** Metric ids in order, at most four. Empty follows the card. */
  val supporting: List<String> = emptyList(),
  /** True gives fatigue a plot of its own where it fits, false never, null follows the card. */
  val fatigueLine: Boolean? = null,
  /** The period the widget was last pressed to, with the card's period then. Null follows the card. */
  val period: PeriodChoice? = null,
)

/**
 * A period a widget was pressed to, and the card's period when it was. One choice serves every
 * Summary widget. It holds while the card still sits on [cardAt], so a later change on the card
 * wins and no widget stays stuck on an old press.
 */
data class PeriodChoice(val period: String, val cardAt: String)

/** The periods the card steps through, in the Fitness page's order, by the engine's period id. */
object SummaryPeriod {
  val IDS = listOf("7d", "1m", "3m", "6m", "1y")
  const val DEFAULT = "1m"

  /** The period a press moves to: the next, with the last going back to the first. */
  fun next(id: String): String = IDS[(IDS.indexOf(id).takeIf { it >= 0 }?.plus(1) ?: IDS.indexOf(DEFAULT) + 1) % IDS.size]

  /**
   * The period a widget draws: the card's, unless a press holds against it. Null on a snapshot that
   * names no period, which draws its month with no button.
   */
  fun effective(snap: WidgetSnapshot, choice: PeriodChoice?): String? {
    val card = snap.summaryPeriod?.takeIf { it in IDS } ?: return null
    return choice?.takeIf { it.cardAt == card && it.period in IDS }?.period ?: card
  }
}

/** The period button: the label it draws and the words a screen reader says. */
data class PeriodButton(val label: String, val spoken: String)

/**
 * The stored form of a [SummaryPlacement], one key per field and widget id. Forgetting a widget
 * and moving it to a new id both read [PREFIXES], so a field listed here is carried by both.
 */
object SummaryPlacementStore {
  const val HERO = "hero_"
  const val SPARKLINE = "sparkline_"
  const val SUPPORTING = "supporting_"
  const val FATIGUE = "fatigue_"

  /** The one period choice every widget shares, so these two keys carry no widget id. */
  const val PERIOD = "period"
  const val PERIOD_CARD = "period_card"

  val PREFIXES = listOf(HERO, SPARKLINE, SUPPORTING, FATIGUE)

  fun decode(values: Map<String, *>, widgetId: Int): SummaryPlacement =
    SummaryPlacement(
      hero = values[HERO + widgetId] as? String,
      sparkline = onOff(values[SPARKLINE + widgetId]),
      supporting =
        (values[SUPPORTING + widgetId] as? String)?.split(',')?.filter { it.isNotEmpty() }.orEmpty(),
      fatigueLine = onOff(values[FATIGUE + widgetId]),
      period =
        (values[PERIOD] as? String)?.let { period ->
          (values[PERIOD_CARD] as? String)?.let { PeriodChoice(period, it) }
        },
    )

  /** Only the fields that do not follow the card, so following is the absence of a key. */
  fun encode(widgetId: Int, placement: SummaryPlacement): Map<String, String> {
    val out = LinkedHashMap<String, String>()
    placement.hero?.let { out[HERO + widgetId] = it }
    placement.sparkline?.let { out[SPARKLINE + widgetId] = if (it) "on" else "off" }
    val supporting = placement.supporting.take(SummaryWidget.SUPPORTING_MAX)
    if (supporting.isNotEmpty()) out[SUPPORTING + widgetId] = supporting.joinToString(",")
    placement.fatigueLine?.let { out[FATIGUE + widgetId] = if (it) "on" else "off" }
    return out
  }

  private fun onOff(value: Any?): Boolean? =
    when (value) {
      "on" -> true
      "off" -> false
      else -> null
    }
}

/** One row of the picker: the id a placement stores and the name the snapshot gives it. */
data class SummaryOption(val id: String, val label: String)

/** The words the size rule measures, so each box is sized from what it prints. */
data class SummaryWords(
  val value: String,
  /** The short change, "+6", or null where none is drawn. */
  val change: String? = null,
  /** The period under the short change, "30 days". */
  val period: String? = null,
  val name: String,
  /** The age line when fresh. */
  val age: String = "",
  /** The age line when stale, which may take two lines. */
  val stale: String? = null,
  val fatigueName: String = "",
  val fatigueValue: String = "",
  val formName: String = "",
  val formZone: String = "",
)

/** What a placement asks of the size rule beyond its box. */
data class SummaryAsk(
  val fontScale: Float = 1f,
  /** The headline's id: a form or HRV headline changes which rows the list leads with. */
  val hero: String = "fitness",
  /** The card hides the plot, so the layouts with no plot are drawn. */
  val chartHidden: Boolean = false,
  /** Fatigue's own plot on the square and wide sizes, where it fits. */
  val fatiguePlot: Boolean = false,
  /** The chosen figures the list may hold. */
  val figures: Int = 2,
  /** The chosen figures the large size may hold, which draws form's own row whatever the headline. */
  val largeFigures: Int = figures,
)

/** How fatigue is drawn: not at all, as a number, as its own plot, a row over the age, or beside it. */
enum class FatigueShown { NONE, NUMBER, PLOT, ROW, FOOT }

/**
 * Every height and choice a box draws with, in dp, from the box, the text scale and the words
 * alone. Each plot's image is drawn at exactly its height, and the room left over stays blank.
 */
data class SummaryGeometry(
  val size: SummarySize,
  /** The headline's plot, 0 where none is drawn. */
  val plotDp: Int,
  val plotWidthDp: Int,
  val fatigue: FatigueShown = FatigueShown.NONE,
  val fatiguePlotDp: Int = 0,
  val fatiguePlotWidthDp: Int = 0,
  /** The form chart on the large size, 0 where none is drawn. */
  val formChartDp: Int = 0,
  val formChartWidthDp: Int = 0,
  /** The list's rows in order: "fatigue", "form", "fitness" or "fig0" to "fig3". */
  val rows: List<String> = emptyList(),
  /** On the wide size with no plot, the rows of the list's second column. */
  val rowsRight: List<String> = emptyList(),
  /** A plain row's height; a zoned row takes two lines. */
  val rowDp: Float = 0f,
  /** Rows draw their values at 18 sp rather than 11. */
  val bigRows: Boolean = false,
  /** The chosen figures drawn, on the large size. */
  val figures: Int = 0,
  /** The large one-column grid's cells across. */
  val across: Int = 0,
  /** The short change beside the number, else the full words under it or beside it. */
  val changeBeside: Boolean = true,
  /** The period under the short change. */
  val period: Boolean = true,
  /** The number's line, which tightens where nothing two-line stands beside it. */
  val numberLineDp: Int = SummaryWidget.LINE,
  /** The age on the name's line. */
  val ageUp: Boolean = false,
  val ageLines: Int = 1,
  /** Form with its zone beside the headline on the square. */
  val formBeside: Boolean = false,
  /** Form with its zone under the headline, on a square with no plot. */
  val formUnder: Boolean = false,
  /** The age, refresh and record. */
  val actions: Boolean = false,
  /** Refresh and record beside the headline rather than along the bottom. */
  val actionsTop: Boolean = false,
  /** The left column's width and the gap after it, on the two-column sizes. */
  val leftDp: Int = 0,
  val gapDp: Int = 0,
)

/**
 * What the Summary widget draws, decided from the snapshot alone. It holds no Android type, so
 * the choices run on the JVM: which card a placement shows, what each box has room for, which
 * plots it draws and what a screen reader says for them.
 *
 * The card is the in-app summary card the snapshot carries. A placement may choose a hero among
 * the card's own heroes, a sparkline setting, a fatigue setting and a supporting row among the
 * metrics the snapshot carries; anything it leaves unset follows the card. A chosen hero moves the
 * card's hero into the supporting row rather than dropping it.
 */
object SummaryWidget {
  const val SUPPORTING_MAX = 4

  /** The metrics every snapshot carries a reading for, whatever its card or metric list holds. */
  private val HEADLINE_IDS = listOf("form", "fitness", "fatigue", "hrv", "rhr")
  private val FORM_ZONES = listOf("highRisk", "optimal", "greyZone", "fresh", "transition")

  /**
   * A launcher reports a row as 51dp tall and two as 117dp, so anything under this is one row. A
   * host that has not reported a size yet gives 0, which is not a row.
   */
  const val SHORT_BELOW_DP = 100

  fun isShort(heightDp: Int): Boolean = heightDp in 1 until SHORT_BELOW_DP

  /** The width from which a box is wide, and the width and height from which it is large. */
  const val WIDE_FROM_DP = 300
  const val LARGE_FROM_DP = 200

  fun sizeFor(widthDp: Int, heightDp: Int): SummarySize =
    when {
      isShort(heightDp) -> SummarySize.SHORT
      widthDp >= LARGE_FROM_DP && heightDp >= LARGE_FROM_DP -> SummarySize.LARGE
      widthDp >= WIDE_FROM_DP -> SummarySize.MEDIUM
      else -> SummarySize.SMALL
    }

  /** Where one row tall has room for refresh beside the headline. */
  fun showsRefresh(widthDp: Int): Boolean = widthDp >= LARGE_FROM_DP

  // ---- the size rule ---------------------------------------------------------------------------

  const val MIN_PLOT = 40f
  const val MIN_FATIGUE_PLOT = 32f
  private const val GAP = 4f
  private const val ACT = 40f
  private const val BTN = 48f

  /**
   * The number's line holds a two-line change beside it. Digits have no descenders, so with
   * nothing two-line beside it the line tightens to the number's own height.
   */
  const val LINE = 44
  const val LINE_TIGHT = 38

  /** The form chart's floor on the large size, which grows with text up to 1.3. */
  fun formChartMin(fontScale: Float): Int = (48f * min(fontScale, 1.3f)).roundToInt()

  /** A box the host has not sized yet draws as the commonest square. */
  private const val UNSIZED_WIDTH = 141
  private const val UNSIZED_HEIGHT = 158

  private class Lines(s: Float) {
    val name = 15f * s
    val caption = 14f * s
    val row = 15f * s
    val zoned = 29f * s
    val cell = 29f * s
  }

  /**
   * The width [text] takes at [px], from the face's advance widths in em rather than a measured
   * paint, so the rule runs anywhere and gives the same answer on every launcher.
   */
  fun textWidth(text: String?, px: Float, bold: Boolean = false): Float {
    if (text == null) return 0f
    var em = 0f
    var i = 0
    while (i < text.length) {
      val c = text.codePointAt(i)
      em +=
        when {
          c >= 0x2e80 -> 1f
          c in '0'.code..'9'.code -> if (bold) 0.6f else 0.57f
          c == ' '.code || c == 0xa0 -> 0.26f
          c in 'A'.code..'Z'.code -> 0.66f
          c < 0x10000 && c.toChar() in ".,:;·|il()" -> 0.28f
          else -> if (bold) 0.56f else 0.52f
        }
      i += Character.charCount(c)
    }
    return em * px
  }

  /** The layout and every height a box draws with. */
  fun geometry(widthDp: Int, heightDp: Int, ask: SummaryAsk, words: SummaryWords): SummaryGeometry {
    val size = sizeFor(widthDp, heightDp)
    val w = (if (widthDp > 0) widthDp else UNSIZED_WIDTH).toFloat()
    val h = (if (heightDp > 0) heightDp else UNSIZED_HEIGHT).toFloat()
    return when (size) {
      SummarySize.SHORT -> short(w, h)
      SummarySize.SMALL -> square(w, h, ask, words)
      SummarySize.MEDIUM -> wide(w, h, ask)
      SummarySize.LARGE -> large(w, h, ask, words)
    }
  }

  /** One row: the headline and its change, refresh from 200 wide and a small plot from 300. */
  private fun short(w: Float, h: Float): SummaryGeometry {
    val inner = h - 8f
    val plotW = if (w >= 300f) w - 32f - 48f - 8f - 92f - 8f else 0f
    return SummaryGeometry(
      size = SummarySize.SHORT,
      plotDp = if (plotW > 0f) min(inner - 6f, 60f).roundToInt() else 0,
      plotWidthDp = plotW.roundToInt(),
      numberLineDp = if (h >= 68f) LINE else (inner - 16f).roundToInt(),
      actions = w >= 200f,
    )
  }

  private data class SquareState(
    val ageLines: Int,
    val beside: Boolean,
    val period: Boolean,
    val ageUp: Boolean,
  )

  /**
   * Under 300 wide and under 200 tall, or under 200 wide. Before the plot goes under [MIN_PLOT],
   * lines give way in a fixed order: a stale age falls to one line, the change joins the number's
   * line, the age joins the name's line where it fits there, then the period caption goes. Lines
   * give way only when that saves the plot.
   */
  private fun square(w: Float, h: Float, ask: SummaryAsk, t: SummaryWords): SummaryGeometry {
    val s = ask.fontScale
    val l = Lines(s)
    val iw = w - 32f
    val ih = h - 16f
    val none = ask.chartHidden
    val btn = w >= 200f
    val tall = h >= 148f
    val act = if (btn && tall) ACT else 0f
    val dig = if (t.value.length > 2) 20f else 0f
    val form = !none && w >= 182f + dig && s < 1.2f && ask.hero != "form" && (!btn || tall)
    val lw =
      if (form) iw - 14f - max(textWidth(t.formName, 11f * s) + 10f, textWidth(t.formZone, 10f * s)) else iw
    val numW = textWidth(t.value, 32f, bold = true)
    fun fits(per: Boolean) =
      t.change != null &&
        numW + 8f + max(textWidth(t.change, 11f * s, bold = true), if (per) textWidth(t.period, 10f * s) else 0f) <= lw
    val nameW = textWidth(t.name, 11f * s) + 10f
    val age = t.stale ?: t.age
    val ageLong = if (t.stale != null && textWidth(t.stale, 10f * s) > iw) 2 else 1
    val formH = if (form) l.name + 24f + 12.3f * s + 2f else 0f
    val blockH = if (none && ask.hero != "form") l.name + 24f + 12.3f * s + GAP else 0f

    fun line(st: SquareState): Float {
      val pairH = if (st.period) 28.7f * s else 15f * s
      return if (st.beside) max((if (st.period) LINE else LINE_TIGHT).toFloat(), pairH) else LINE_TIGHT.toFloat()
    }
    fun plot(st: SquareState): Float {
      val headH = max(l.name + line(st) + if (st.beside || t.change == null) 0f else l.row, formH)
      val foot = if (act > 0f) act else if (st.ageUp) 0f else st.ageLines * l.caption + GAP
      return ih - headH - GAP - foot - blockH
    }

    val first = SquareState(ageLines = ageLong, beside = fits(true), period = true, ageUp = false)
    var st = first
    // The two-row box under 148 tall keeps its own head, with refresh beside it.
    val keepsHead = none || (btn && !tall)
    fun step(ok: Boolean, next: SquareState) {
      if (plot(st) >= MIN_PLOT || keepsHead || !ok) return
      st = next
    }
    step(st.ageLines == 2, st.copy(ageLines = 1))
    step(!st.beside && fits(true), st.copy(beside = true))
    step(act == 0f && nameW + 8f + textWidth(age, 10f * s) <= iw, st.copy(ageUp = true))
    step(fits(false) && (st.period || !st.beside), st.copy(beside = true, period = false))
    if (plot(st) < MIN_PLOT) st = first

    var p =
      when {
        none -> 0f
        btn && !tall -> ih - 62f * max(1f, s * 0.95f) - 4f
        else -> plot(st)
      }
    if (p < MIN_PLOT) p = 0f
    var fatigue = FatigueShown.NONE
    var f = 0f
    if (ask.fatiguePlot && p > 0f && !(btn && !tall)) {
      val free = p - MIN_PLOT - GAP - l.row
      if (free >= MIN_FATIGUE_PLOT) {
        f = max(MIN_FATIGUE_PLOT, (free * 0.45f).roundToInt().toFloat())
        p -= GAP + l.row + f
        fatigue = FatigueShown.PLOT
      } else if (
        act == 0f && !st.ageUp &&
          textWidth(age, 10f * s) + 12f + textWidth(t.fatigueName + " " + t.fatigueValue, 11f * s) + 10f <= iw
      ) {
        fatigue = FatigueShown.FOOT
      } else if (p - l.row - GAP >= MIN_PLOT) {
        p -= l.row + GAP
        fatigue = FatigueShown.ROW
      }
    }
    return SummaryGeometry(
      size = SummarySize.SMALL,
      plotDp = p.roundToInt(),
      plotWidthDp = iw.roundToInt(),
      fatigue = fatigue,
      fatiguePlotDp = f.roundToInt(),
      fatiguePlotWidthDp = iw.roundToInt(),
      changeBeside = st.beside,
      period = st.period,
      numberLineDp = line(st).roundToInt(),
      ageUp = st.ageUp,
      ageLines = st.ageLines,
      formBeside = form,
      formUnder = blockH > 0f,
      actions = btn,
      actionsTop = btn && !tall,
    )
  }

  private class Columns(w: Float) {
    val inner = w - 32f
    val wide = w >= 372f
    val gap = if (wide) 20f else 14f
    val left = ((inner - gap) * (if (wide) 0.5f else 0.43f)).roundToInt().toFloat()
    val right = inner - gap - left
  }

  private data class Row(val id: String, val zoned: Boolean)

  /** The list's rows: fatigue and form with its zone lead unless the headline is one of them. */
  private fun listItems(hero: String, figures: Int): List<Row> {
    val lead =
      when (hero) {
        "form" -> listOf("fitness", "fatigue")
        "hrv" -> emptyList()
        else -> listOf("fatigue", "form")
      }
    return lead.map { Row(it, it == "form") } + (0 until figures).map { Row("fig$it", false) }
  }

  private class Fit(val rows: List<Row>, val rowDp: Float, val big: Boolean)

  /** The rows a list of [room] holds: a zoned row is two lines, the rest one, the last go first. */
  private fun listFit(room: Float, columnDp: Float, s: Float, items: List<Row>): Fit {
    val l = Lines(s)
    val zoned = if (items.any { it.zoned }) 1 else 0
    val n = max(0, min(items.size, floor((room - zoned * l.zoned) / l.row + zoned + 0.001f).toInt()))
    val plain = n - if (zoned == 1 && n > 0) 1 else 0
    val rest = if (plain > 0) (room - zoned * l.zoned) / plain else 0f
    val big = rest >= 24f * s && columnDp >= 156f * s
    val rowDp = if (plain > 0) min(if (big) 30f else 20f * s, rest) else 0f
    return Fit(items.take(n), rowDp, big)
  }

  /** From 300 wide, 100 to 199 tall: the headline and its plot on the left, the list on the right. */
  private fun wide(w: Float, h: Float, ask: SummaryAsk): SummaryGeometry {
    val s = ask.fontScale
    val l = Lines(s)
    val k = Columns(w)
    val ih = h - 16f
    val items = listItems(ask.hero, ask.figures)
    if (ask.chartHidden) {
      // No plot: the headline and the actions share the top, the list runs in two columns under it.
      val room = ih - (l.name + LINE) - GAP
      val cw = (k.inner - k.gap) / 2f
      val a = listFit(room, cw, s, items.take((items.size + 1) / 2))
      val b = listFit(room, cw, s, items.drop(a.rows.size).map { it.copy(zoned = false) })
      return SummaryGeometry(
        size = SummarySize.MEDIUM,
        plotDp = 0,
        plotWidthDp = 0,
        fatigue = FatigueShown.NUMBER,
        rows = a.rows.map { it.id },
        rowsRight = b.rows.map { it.id },
        rowDp = if (b.rowDp > 0f) min(a.rowDp, b.rowDp) else a.rowDp,
        bigRows = a.big && b.big,
        changeBeside = !k.wide,
        actions = true,
        actionsTop = true,
        leftDp = cw.roundToInt(),
        gapDp = k.gap.roundToInt(),
      )
    }
    val p = ih - l.name - LINE - GAP
    val room = ih - ACT
    if (ask.fatiguePlot && ask.hero != "form") {
      val rest = items.filter { it.id != "fatigue" }
      val zoned = if (rest.any { it.zoned }) l.zoned else 0f
      val avail = room - zoned - l.row - GAP
      if (avail >= MIN_FATIGUE_PLOT) {
        val shown = min(ask.figures, max(0, floor((avail - MIN_FATIGUE_PLOT) / l.row).toInt()))
        return SummaryGeometry(
          size = SummarySize.MEDIUM,
          plotDp = p.roundToInt(),
          plotWidthDp = k.left.roundToInt(),
          fatigue = FatigueShown.PLOT,
          fatiguePlotDp = floor(avail - shown * l.row).toInt(),
          fatiguePlotWidthDp = k.right.roundToInt(),
          rows = rest.take(rest.size - ask.figures + shown).map { it.id },
          rowDp = l.row,
          changeBeside = !k.wide,
          actions = true,
          leftDp = k.left.roundToInt(),
          gapDp = k.gap.roundToInt(),
        )
      }
    }
    val fit = listFit(room, k.right, s, items)
    return SummaryGeometry(
      size = SummarySize.MEDIUM,
      plotDp = if (p >= 28f) p.roundToInt() else 0,
      plotWidthDp = k.left.roundToInt(),
      fatigue = if (fit.rows.any { it.id == "fatigue" }) FatigueShown.NUMBER else FatigueShown.NONE,
      rows = fit.rows.map { it.id },
      rowDp = fit.rowDp,
      bigRows = fit.big,
      changeBeside = !k.wide,
      actions = true,
      leftDp = k.left.roundToInt(),
      gapDp = k.gap.roundToInt(),
    )
  }

  /**
   * From 200 by 200: one column under 300 wide, with refresh and record beside the headline, and
   * two columns from 300. Each keeps fatigue's number, the chosen figures and six weeks of form
   * over its zones; fatigue's own plot joins from 300 tall where the form chart keeps its floor.
   */
  private fun large(w: Float, h: Float, ask: SummaryAsk, t: SummaryWords): SummaryGeometry {
    val s = ask.fontScale
    val l = Lines(s)
    val iw = w - 32f
    val ih = h - 16f
    val formMin = formChartMin(s).toFloat()
    if (w < 300f) {
      val numW = textWidth(t.value, 32f, bold = true)
      val pairW =
        if (t.change == null) 0f
        else max(textWidth(t.change, 11f * s, bold = true), textWidth(t.period, 10f * s))
      // Refresh and record stay beside the headline; a change with no room beside them goes under the number.
      val beside = numW + 8f + pairW + 8f + 2f * BTN <= iw
      val headH = max(l.name + LINE + if (beside) 0f else l.row, BTN + l.caption)
      val across = max(1, min(4, floor(iw / (64f * s)).toInt()))
      val fixed = headH + GAP * 3f + l.row + 2f
      fun cellsH(m: Int): Float {
        val lines = ceil(m / across.toFloat())
        return lines * l.cell + (lines - 1f) * 2f
      }
      var n = ask.largeFigures + 1
      while (n > 1 && ih - fixed - cellsH(n) < MIN_PLOT + formMin) n--
      val spare = ih - fixed - cellsH(n)
      val formChart = spare >= MIN_PLOT + formMin
      val p = if (formChart) MIN_PLOT + ((spare - MIN_PLOT - formMin) * 0.55f).roundToInt() else max(0f, spare)
      return SummaryGeometry(
        size = SummarySize.LARGE,
        plotDp = p.roundToInt(),
        plotWidthDp = iw.roundToInt(),
        fatigue = FatigueShown.NUMBER,
        formChartDp = if (formChart) (spare - p).roundToInt() else 0,
        formChartWidthDp = iw.roundToInt(),
        figures = n - 1,
        across = across,
        changeBeside = beside,
        actions = true,
        actionsTop = true,
      )
    }
    val k = Columns(w)
    val body = ih - ACT - GAP
    val left0 = l.name + LINE + GAP
    // The right column: the figures, form's row, its chart and its span.
    fun right(figures: Int, rowDp: Float) = body - figures * rowDp - 17f - l.zoned - l.caption
    var figures = ask.largeFigures
    var rowDp = max(l.row, min(30f, body * 0.42f / max(1, figures)))
    while (figures > 0 && right(figures, rowDp) < formMin) {
      if (rowDp > l.row) rowDp = max(l.row, rowDp - 1f) else figures--
    }
    val formH = right(figures, rowDp)
    var p = body - left0 - GAP - l.row
    var p2 = 0f
    if (h >= 300f && formH >= formMin) {
      val both = body - left0 - GAP - l.row - l.caption - GAP
      val p1 = (both * 0.52f).roundToInt().toFloat()
      if (p1 >= MIN_PLOT && both - p1 >= MIN_FATIGUE_PLOT) {
        p = p1
        p2 = both - p1
      }
    }
    return SummaryGeometry(
      size = SummarySize.LARGE,
      plotDp = p.roundToInt(),
      plotWidthDp = k.left.roundToInt(),
      fatigue = if (p2 > 0f) FatigueShown.PLOT else FatigueShown.NUMBER,
      fatiguePlotDp = p2.roundToInt(),
      fatiguePlotWidthDp = k.left.roundToInt(),
      formChartDp = if (formH >= formMin) formH.roundToInt() else 0,
      formChartWidthDp = k.right.roundToInt(),
      figures = figures,
      rowDp = rowDp,
      bigRows = rowDp >= 24f * s && k.right >= 156f * s,
      changeBeside = !k.wide,
      actions = true,
      leftDp = k.left.roundToInt(),
      gapDp = k.gap.roundToInt(),
    )
  }

  /**
   * The bytes the plot images of one drawing take, each drawn once per theme. A host refuses a
   * drawing whose images pass its limit, so the largest box is held under it.
   */
  fun plotBytes(g: SummaryGeometry, density: Float): Long {
    fun px(dp: Int) = (dp * density).roundToInt().toLong()
    val plots =
      listOf(
        g.plotWidthDp to g.plotDp,
        g.fatiguePlotWidthDp to g.fatiguePlotDp,
        g.formChartWidthDp to g.formChartDp,
      )
    return plots.sumOf { (w, h) -> if (w > 0 && h > 0) px(w) * px(h) * 4L else 0L } * 2L
  }

  /** What a host lets one drawing's images take: one and a half screens of ARGB pixels. */
  fun bitmapLimitBytes(screenWidthPx: Int, screenHeightPx: Int): Long =
    screenWidthPx.toLong() * screenHeightPx * 4L * 3L / 2L

  // ---- what a placement draws ------------------------------------------------------------------

  /** The headline, its change in the snapshot's words, and where its period is printed. */
  fun hero(snap: WidgetSnapshot, card: SummaryCard): SummaryHero {
    val id = card.hero.id
    val plot =
      when (id) {
        "fitness" -> snap.plots.fitness
        "form" -> snap.plots.form
        "hrv" -> snap.plots.hrv
        else -> null
      }
    val change = plot?.at(card.period)?.change
    val span = windowSpan(plot, card.period, if (id == "hrv") snap.chartSpans.hrv else snap.chartSpans.fitness)
    val zone = if (id == "form") snap.formZoneLabel?.takeIf { it.isNotEmpty() } else null
    return SummaryHero(
      id = id,
      name = if (zone == null) card.hero.label else "${card.hero.label} · $zone",
      value = card.hero.value,
      colorKey = card.hero.colorKey,
      change = change?.short,
      words = change?.let { it.words ?: it.short },
      period = span.takeIf { change != null },
      spanNearPlot = span.takeIf { change == null && card.sparkline != "none" },
      spoken = change?.spoken,
    )
  }

  /**
   * What the window over [period] covers, in the engine's words: the period's long name where the
   * library covers it, else the days held. The 30 day [fallback] stands only where the snapshot
   * names no period or carries no windows, since it words the sparkline tail whatever the period.
   */
  private fun windowSpan(plot: MeasurePlot?, period: String?, fallback: String?): String? {
    if (plot == null) return fallback
    plot.at(period).span?.let { return it }
    return fallback.takeIf { period == null || plot.periods.isEmpty() }
  }

  /** The caption under fatigue's plot, which draws the same window as the headline's period. */
  fun fatigueSpan(snap: WidgetSnapshot, card: SummaryCard): String? =
    windowSpan(snap.plots.fatigue, card.period, snap.chartSpans.fitness)

  /** The words [geometry] sizes a placement by; [age] is the age line as the renderer phrases it. */
  fun words(snap: WidgetSnapshot, card: SummaryCard, age: String = "", stale: String? = null): SummaryWords {
    val hero = hero(snap, card)
    return SummaryWords(
      value = hero.value,
      change = hero.change,
      period = hero.period,
      name = hero.name,
      age = age,
      stale = stale,
      fatigueName = snap.metricLabels["fatigue"] ?: "Fatigue",
      fatigueValue = snap.fatigue.display(),
      formName = snap.metricLabels["form"] ?: "Form",
      formZone = snap.formZoneLabel.orEmpty(),
    )
  }

  /** What a placement asks of the size rule: its headline, its plots and its figures. */
  fun ask(snap: WidgetSnapshot, card: SummaryCard, fontScale: Float): SummaryAsk =
    SummaryAsk(
      fontScale = fontScale,
      hero = card.hero.id,
      chartHidden = chart(snap, card) == SummaryChart.None,
      fatiguePlot = card.fatigueLine && fatigueChart(snap, card.period) != SummaryChart.None,
      figures = figures(card).size,
      largeFigures = figures(card, SummarySize.LARGE).size,
    )

  /**
   * The chosen figures a list may hold: the card's entries, less what the list already leads with.
   * The large size always draws fatigue and form's own rows beside the headline, so those are its
   * lead whatever the headline; fitness under a form headline is a figure there like any other.
   */
  fun figures(card: SummaryCard, size: SummarySize? = null): List<SummaryEntry> {
    val lead =
      if (size == SummarySize.LARGE) listOf("fatigue", "form", card.hero.id)
      else listItems(card.hero.id, 0).map { it.id } + card.hero.id
    return card.entries.filter { it.id !in lead }.take(SUPPORTING_MAX)
  }

  /** One list row by the id [geometry] gives it: a reading of training load, or a chosen figure. */
  fun row(snap: WidgetSnapshot, card: SummaryCard, id: String, size: SummarySize? = null): SummaryEntry? =
    if (id.startsWith("fig")) {
      figures(card, size).getOrNull(id.removePrefix("fig").toIntOrNull() ?: -1)
    } else {
      entry(snap, snap.summaryCard ?: fallbackCard(snap), id)
    }

  /** The heroes the picker offers, which are the card's own, named as the snapshot names them. */
  fun heroChoices(snap: WidgetSnapshot): List<SummaryOption> {
    val base = snap.summaryCard ?: fallbackCard(snap)
    return snap.summaryHeroes.mapNotNull { id -> entry(snap, base, id)?.let { SummaryOption(id, it.label) } }
  }

  /** The supporting metrics the picker offers: every one the snapshot carries, in the card's order. */
  fun supportingChoices(snap: WidgetSnapshot): List<SummaryOption> =
    snap.summaryMetrics.map { SummaryOption(it.id, it.label) }

  /** The card a placement draws. A hero the card does not offer follows the card's own. */
  fun card(snap: WidgetSnapshot, placement: SummaryPlacement): SummaryCard {
    val base = snap.summaryCard ?: fallbackCard(snap)
    val hero =
      placement.hero
        ?.takeIf { it in snap.summaryHeroes && it != base.hero.id }
        ?.let { entry(snap, base, it) }
        ?: base.hero

    val entries =
      if (placement.supporting.isEmpty()) {
        (listOf(base.hero) + base.entries).filter { it.id != hero.id }.take(SUPPORTING_MAX)
      } else {
        placement.supporting.distinct().mapNotNull { entry(snap, base, it) }.take(SUPPORTING_MAX)
      }

    val shows = placement.sparkline ?: (base.sparkline != "none")
    return SummaryCard(
      hero = hero,
      entries = entries,
      sparkline =
        when {
          !shows || hero.id == "weekHours" -> "none"
          hero.id == "hrv" -> "hrv"
          else -> "fitnessForm"
        },
      heroSparkline =
        when {
          !shows || hero.id == "weekHours" -> emptyList()
          hero.id == base.hero.id -> base.heroSparkline
          hero.id == "hrv" -> snap.hrvSparkline
          else -> emptyList()
        },
      fatigueLine = placement.fatigueLine ?: base.fatigueLine,
      period = SummaryPeriod.effective(snap, placement.period),
    )
  }

  /**
   * The button that steps the period, or null where the snapshot names no period, the plot has no
   * room for its 48dp target, or no plot is drawn.
   */
  fun periodButton(snap: WidgetSnapshot, card: SummaryCard, g: SummaryGeometry? = null): PeriodButton? {
    val id = card.period ?: return null
    if (g != null && (g.plotDp < PERIOD_BUTTON_DP || g.plotWidthDp < 2 * PERIOD_BUTTON_DP)) return null
    if (chart(snap, card) == SummaryChart.None) return null
    val label = snap.periodLabels.firstOrNull { it.id == id } ?: return null
    return PeriodButton(label.short, label.long)
  }

  /** The button's target, in dp, which a plot has to be at least as tall as to carry it. */
  const val PERIOD_BUTTON_DP = 48

  /** A snapshot with no card (disabled in the app, or written before it) still has form and four metrics. */
  private fun fallbackCard(snap: WidgetSnapshot): SummaryCard =
    SummaryCard(
      hero = metricEntry(snap, "form"),
      entries = listOf("fitness", "fatigue", "hrv", "rhr").map { metricEntry(snap, it) },
      sparkline = "fitnessForm",
    )

  /**
   * One metric by id: the snapshot's list of every summary metric first, then what the card
   * already holds, then the headline metrics every snapshot carries.
   */
  private fun entry(snap: WidgetSnapshot, base: SummaryCard, id: String): SummaryEntry? =
    snap.summaryMetrics.firstOrNull { it.id == id }
      ?: (listOf(base.hero) + base.entries).firstOrNull { it.id == id }
      ?: id.takeIf { it in HEADLINE_IDS }?.let { metricEntry(snap, it) }

  private fun metricEntry(snap: WidgetSnapshot, id: String): SummaryEntry {
    val m =
      when (id) {
        "form" -> snap.form
        "fitness" -> snap.fitness
        "fatigue" -> snap.fatigue
        "hrv" -> snap.hrv
        else -> snap.rhr
      }
    return SummaryEntry(
      id = id,
      label = snap.metricLabels[id] ?: id.replaceFirstChar { it.uppercase() },
      value = m.display(),
      trendDir = m.trendDir,
      verdict = m.verdict,
      spoken = m.spoken,
      colorKey =
        when (id) {
          "form" -> "formZone"
          "fitness" -> "blue"
          "fatigue" -> "fatigue"
          else -> "default"
        },
    )
  }

  /**
   * What the key dot beside a value is coloured by: the `blue` or `fatigue` series, or the zone
   * form sits in. The value itself is primary text. An entry with no measure colour, or a zone
   * this build does not know, draws no dot.
   */
  fun keyTone(colorKey: String, formZone: String?): String? =
    when (colorKey) {
      "blue", "fatigue" -> colorKey
      "formZone" -> formZone?.takeIf { it in FORM_ZONES }
      else -> null
    }

  /**
   * The arrow the engine's trend glyph names beside a chosen figure, the one the app draws beside
   * the same number. Flat is drawn rather than left blank, and a direction this build does not
   * know draws flat.
   */
  fun trendArrow(dir: String): String =
    when (dir) {
      "up" -> "↑"
      "down" -> "↓"
      else -> "→"
    }

  /** The days a form headline's plot draws, the same as fitness's. */
  const val HERO_PLOT_DAYS = 30

  /** The headline's plot: its own measure alone, on its own scale, or nothing where it is hidden. */
  fun chart(snap: WidgetSnapshot, card: SummaryCard): SummaryChart =
    when {
      card.sparkline == "none" -> SummaryChart.None
      card.sparkline == "hrv" -> {
        val plot = snap.plots.hrv?.at(card.period)
        val series =
          if (card.period != null) plot?.line.orEmpty()
          else card.heroSparkline.takeIf { it.size >= 2 } ?: snap.hrvSparkline
        line("hrv", series, plot?.scale, HRV_PLOT_SPAN)
      }
      card.hero.id == "form" ->
        formPeriodZones(snap, card.period)?.let { SummaryChart.Zones(it) } ?: fitnessChart(snap, card.period)
      else -> fitnessChart(snap, card.period)
    }

  /** Form over its zones for the period's days, from the plot's own values where it carries them. */
  private fun formPeriodZones(snap: WidgetSnapshot, period: String?): FormZoneChart? {
    val values = snap.plots.form?.at(period)?.values.orEmpty()
    return if (period != null && values.size >= 2) formZones(snap, given = values)
    else formZones(snap, HERO_PLOT_DAYS)
  }

  private fun fitnessChart(snap: WidgetSnapshot, period: String? = null): SummaryChart =
    line(
      "fitness",
      snap.plots.fitness?.at(period)?.line?.takeIf { it.size >= 2 } ?: snap.fitnessSparkline,
      snap.plots.fitness?.at(period)?.scale,
      LOAD_PLOT_SPAN,
    )

  /** Fatigue's own plot, on its own scale over the same days as fitness's. */
  fun fatigueChart(snap: WidgetSnapshot, period: String? = null): SummaryChart =
    line(
      "fatigue",
      snap.plots.fatigue?.at(period)?.line?.takeIf { it.size >= 2 } ?: snap.fatigueSparkline,
      snap.plots.fatigue?.at(period)?.scale,
      LOAD_PLOT_SPAN,
    )

  private fun line(measure: String, values: List<Float>, scale: PlotScale?, minSpan: Int): SummaryChart {
    if (values.size < 2) return SummaryChart.None
    val drawn = scale ?: plotScale(values, minSpan) ?: return SummaryChart.None
    return SummaryChart.Line(measure, values, drawn)
  }

  /** The least span a fitness plot draws, in points: a steady month stays mid-plot. */
  const val LOAD_PLOT_SPAN = 10

  /** The least span an HRV plot draws, in milliseconds, which moves more day to day. */
  const val HRV_PLOT_SPAN = 20

  /**
   * The limits a plot of [values] draws between, for a snapshot that carries none: the lowest and
   * highest value rounded outward, widened to [minSpan] about the middle, never below zero unless
   * a value is, with a midpoint only where it is whole. Mirrors the engine's rule.
   */
  fun plotScale(values: List<Float>, minSpan: Int): PlotScale? {
    val finite = values.filter { it.isFinite() }
    if (finite.isEmpty()) return null
    val min = finite.min()
    val max = finite.max()
    var low = floor(min).toInt()
    var high = ceil(max).toInt()
    val spare = minSpan - (high - low)
    if (spare > 0) {
      low -= spare / 2
      high += spare - spare / 2
    }
    val floorAt = minOf(floor(min).toInt(), 0)
    if (low < floorAt) {
      high += floorAt - low
      low = floorAt
    }
    val mid = if ((low + high) % 2 == 0) (low + high) / 2 else null
    return PlotScale(low, high, mid)
  }

  /**
   * What a screen reader says for the headline: its name and value, its change with its period,
   * and its plot's limits. [limits] is the phrase with `{{metric}}`, `{{low}}` and `{{high}}`.
   */
  fun heroSpoken(snap: WidgetSnapshot, card: SummaryCard, limits: String): String {
    val hero = hero(snap, card)
    return listOfNotNull(
      "${card.hero.label} ${hero.value}",
      hero.spoken ?: hero.words,
      (chart(snap, card) as? SummaryChart.Line)?.let { plotSpoken(card.hero.label, it.scale, limits) },
    ).joinToString(". ")
  }

  /** A plot's limits as a screen reader says them, for the plot of [metric]. */
  fun plotSpoken(metric: String, scale: PlotScale, limits: String): String =
    limits
      .replace("{{metric}}", metric)
      .replace("{{low}}", scale.low.toString())
      .replace("{{high}}", scale.high.toString())

  /** The form chart's name, today's zone and its span. */
  fun formCaption(snap: WidgetSnapshot): FormChartCaption =
    FormChartCaption(
      title = snap.metricLabels["form"] ?: "Form",
      zone = snap.formZoneLabel?.takeIf { it.isNotEmpty() },
      span = snap.chartSpans.form,
    )

  /**
   * Form over its zones, over its last [days] where given. Absent without two measured days or
   * without the four zone bounds.
   */
  fun formZones(snap: WidgetSnapshot, days: Int? = null, given: List<Float?>? = null): FormZoneChart? {
    val history = snap.formHistory ?: return null
    val values = given ?: if (days == null) history.values else history.values.takeLast(days)
    val measured = values.filterNotNull()
    if (measured.size < 2 || history.zoneBounds.size != FORM_ZONES.size - 1) return null

    val bounds = history.zoneBounds.map { it.toFloat() }
    val low = minOf(measured.min(), bounds.first())
    val high = maxOf(measured.max(), bounds.last())
    val pad = ((high - low) * 0.08f).coerceAtLeast(2f)
    val floor = low - pad
    val ceiling = high + pad

    val edges = listOf(floor) + bounds + listOf(ceiling)
    return FormZoneChart(
      values = values,
      bands = FORM_ZONES.mapIndexed { i, zone -> FormBand(zone, edges[i], edges[i + 1]) },
      min = floor,
      max = ceiling,
    )
  }
}

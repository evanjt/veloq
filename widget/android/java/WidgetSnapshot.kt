package __PKG__.widget

import android.content.Context
import com.veloq.WidgetSnapshotFile
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.roundToInt

data class Metric(
  val value: Double,
  val trendDir: String,
  /** improved, declined, moved or flat: what the app judged the move to be. */
  val verdict: String = "flat",
  val zone: String? = null,
  val delta: Double? = null,
  /** Form only: the pre-formatted readout, so a percentage setting needs no maths here. */
  val text: String? = null,
  /**
   * The name, the reading and the verdict as a screen reader says them, since the arrow carries
   * the verdict in colour alone. Null on a snapshot written before schema 16.
   */
  val spoken: String? = null,
) {
  /** What a value slot prints: the engine's text where it sent one, else the rounded number. */
  fun display(): String = text ?: value.roundToInt().toString()
}

/** Normalised 0..1 route outline (y grows downward) of the latest GPS activity. */
data class RoutePreview(val points: List<Pair<Float, Float>>, val aspect: Float)

/** One attempt on the matched route, in date order; the latest is last and the fastest is the record. */
data class AttemptDot(val current: Boolean, val record: Boolean)

/**
 * What the Last activity widget leads with, worded by the engine: `route` for the rank among the
 * attempts and the gap to the record, `load` for the load against the typical one.
 */
data class Headline(
  val kind: String,
  val label: String,
  val hero: String,
  val detail: String?,
  val dots: List<AttemptDot>,
)

data class Latest(
  val activityId: String?,
  val name: String,
  val distanceLabel: String,
  val durationLabel: String,
  val dateLabel: String,
  val tintHex: String,
  val isPr: Boolean,
  val trainingLoad: Int?,
  val routePreview: RoutePreview?,
  /** Null on a snapshot written before the field, or when the app handed the engine no words. */
  val headline: Headline? = null,
  val loadText: String? = null,
  val sectionPrsText: String? = null,
  /** What the drawn route is, as a screen reader says it. Null with no route drawn. */
  val routeLabel: String? = null,
  /** What the record mark beside the name says. Null when no record was set. */
  val prLabel: String? = null,
  /** The activity's own day, whole days since 1970-01-01 on the wall clock. Null on an older snapshot. */
  val dateDay: Long? = null,
  /**
   * The day word on each day from the activity's own, the last the plain date every later day
   * keeps. Empty on an older snapshot, which keeps [dateLabel].
   */
  val dateLabels: List<String> = emptyList(),
) {
  /**
   * The day word for the phone's local day [today] (whole days since 1970-01-01), picked from the
   * stored words, so the word stays right as days pass without a new snapshot.
   */
  fun dayWord(today: Long): String {
    val day = dateDay
    if (day == null || dateLabels.isEmpty()) return dateLabel
    val age = (today - day).coerceAtLeast(0).coerceAtMost((dateLabels.size - 1).toLong())
    return dateLabels[age.toInt()]
  }

  /**
   * The line under the name: distance and time, then the date on its own line so a long
   * relative date is not cut to fit what the figures leave.
   */
  fun subtitle(): String {
    val figures = listOf(distanceLabel, durationLabel).filter { it.isNotEmpty() }.joinToString(" · ")
    return listOf(figures, dateLabel).filter { it.isNotEmpty() }.joinToString("\n")
  }
}

data class Impact(
  val formBefore: Double,
  val formAfter: Double,
  val beforeText: String?,
  val afterText: String?,
  val beforeZone: String?,
  val afterZone: String?,
  /** The zone the figure before sits in, in the athlete's language. */
  val beforeZoneText: String?,
  /** The zone the figure after sits in, in the athlete's language. */
  val afterZoneText: String?,
  val tssAdded: Int?,
)

data class Weekly(
  val tss: Int,
  val count: Int,
  val deltaPct: Int?,
  val distanceLabel: String,
  val durationLabel: String,
)

/** One pre-formatted summary entry; colorKey names a palette role. */
data class SummaryEntry(
  val id: String,
  val label: String,
  val value: String,
  val trendDir: String,
  val verdict: String = "flat",
  val colorKey: String,
  /** The name, the reading and the verdict as a screen reader says them. */
  val spoken: String? = null,
) {
  /** What a screen reader says for the cell: the engine's words, else the label and the value. */
  fun spokenOrPlain(): String = spoken ?: "$label $value"
}

/**
 * What each chart shows, as a screen reader says it, since a drawn line says nothing aloud. Null
 * for a chart too short to draw, and on a snapshot written before schema 16.
 */
data class ChartLabels(
  /** Fitness and fatigue, the chart beside every hero but HRV. */
  val fitness: String? = null,
  /** HRV, the chart beside an HRV hero. */
  val hrv: String? = null,
  /** Form over its zones, the large size's chart. */
  val form: String? = null,
)

/**
 * The days each chart spans, as its caption reads: "30 days". Null for a chart too short to
 * draw, and on a snapshot written before the captions.
 */
data class ChartSpans(
  val fitness: String? = null,
  val hrv: String? = null,
  val form: String? = null,
)

/** The limits a plot draws between, and its midpoint where the engine found a whole one. */
data class PlotScale(val low: Int, val high: Int, val mid: Int?)

/**
 * A measure's change over the days its plot spans, as the engine words it: "+6" alone, "+6 in 30
 * days" with its period, and the sentence a screen reader says. Words and speech are absent where
 * the app handed over none.
 */
data class PlotChange(val short: String, val words: String? = null, val spoken: String? = null)

/** One measure's plot as the engine wrote it: its limits, its line, oldest first, and its change. */
data class MeasurePlot(
  val scale: PlotScale?,
  val line: List<Float>,
  val change: PlotChange? = null,
  /** Form's line over its zones, where the plot carries it: oldest first, null for an unread day. */
  val values: List<Float?> = emptyList(),
  /** The same plot over each period the card steps through, by the engine's period id. */
  val periods: Map<String, MeasurePlot> = emptyMap(),
  /** What this window covers, as the engine words it: the period's long name, else the days held. */
  val span: String? = null,
) {
  /** The plot over [period], or the month this plot is where the period is absent or unknown. */
  fun at(period: String?): MeasurePlot = period?.let { periods[it] } ?: this
}

/** One period's names: the short label a button draws and the long one a screen reader says. */
data class PeriodLabel(val id: String, val short: String, val long: String)

/**
 * The plots the snapshot carries by measure; null where it carries none or predates them. Form
 * carries its change alone, since it draws on its zones, and fatigue carries no change.
 */
data class MeasurePlots(
  val fitness: MeasurePlot? = null,
  val fatigue: MeasurePlot? = null,
  val form: MeasurePlot? = null,
  val hrv: MeasurePlot? = null,
)

/** Ready-to-render mirror of the in-app summary card, following the app settings. */
data class SummaryCard(
  val hero: SummaryEntry,
  val entries: List<SummaryEntry>,
  /** Which snapshot sparkline to draw: "fitnessForm" | "hrv" | "none". */
  val sparkline: String,
  /** The hero's own daily series, oldest first; empty when it has none or the card hides it. */
  val heroSparkline: List<Float> = emptyList(),
  /** Whether the card draws the fatigue line; a snapshot without it reads false. */
  val fatigueLine: Boolean = false,
  /** The period the plots and the change cover, by the engine's period id. Null draws the month. */
  val period: String? = null,
)

/**
 * Form per day, oldest first, in the unit the athlete reads it in; a day with no value is null.
 * zoneBounds are where the first four zones end, in the same unit as the values.
 */
data class FormHistory(val values: List<Float?>, val asPercent: Boolean, val zoneBounds: List<Int>)

/** One recent sport: the id a deep link needs and the name a surface shows. */
data class RecordShortcut(val type: String, val label: String, val url: String)

/**
 * The pre-computed, pre-formatted snapshot the JS side writes to filesDir. The widget
 * only renders this, it never computes. Parsing is exhaustively null-safe: any missing
 * or malformed field degrades to a neutral default rather than crashing the host.
 * Version skew happens in both directions, so every field added after schema 2 is
 * nullable with a hide/neutral default.
 *
 * Shape mirrors `src/features/home/lib/widgetSnapshot.ts` (schema version 17).
 */
data class WidgetSnapshot(
  val form: Metric,
  val fitness: Metric,
  val fatigue: Metric,
  val hrv: Metric,
  val rhr: Metric,
  val rampRate: Double?,
  val weekly: Weekly,
  val latest: Latest?,
  val impact: Impact?,
  val summaryCard: SummaryCard?,
  val formHistory: FormHistory?,
  val impactLine: String?,
  val metricLabels: Map<String, String>,
  val weekLabel: String,
  val recordLabel: String,
  val refreshLabel: String,
  val refreshingLabel: String,
  val perWeekSuffix: String,
  val formZoneLabel: String?,
  val formSparkline: List<Float>,
  val fitnessSparkline: List<Float>,
  val fatigueSparkline: List<Float>,
  val hrvSparkline: List<Float>,
  /**
   * Seconds since the epoch, when the app wrote this snapshot. Zero on a
   * snapshot written before the field, which reads as "no age to show" rather
   * than as 1970.
   */
  val generatedAt: Long,
  /**
   * The BCP 47 tag of the language the app wrote the snapshot in, which the widget formats its
   * own words in too. Empty on a snapshot that names none.
   */
  val locale: String = "",
  /**
   * True when the library has no activity and no wellness, so the metrics are zeros and not
   * measurements. False on a snapshot written before schema 8.
   */
  val emptyLibrary: Boolean,
  /**
   * Every recent sport, most recent first, pre-localised. The widget picker lists
   * all of them. Empty on a snapshot written before schema 6, or before anything
   * was recorded.
   */
  val recordShortcuts: List<RecordShortcut>,
  /**
   * The head of `recordShortcuts`, capped at what a launcher shows. Single-sport
   * surfaces start its first entry; empty sends them to the picker instead.
   */
  val launcherShortcuts: List<RecordShortcut>,
  /**
   * The small label every widget draws when the numbers come from the sample
   * library, in demo mode and while nobody is signed in. Null on a real library
   * and on a snapshot written before the field.
   */
  val demoLabel: String? = null,
  /**
   * When the sync the numbers came from finished, in seconds. Set only on a snapshot redrawn from
   * stored rows because its pull did not land, where [generatedAt] is the redraw and says nothing
   * about how old the numbers are. Zero when no clean sync is recorded or the field is absent.
   */
  val dataAsOf: Long = 0L,
  /** The words that say the numbers are as of the last sync, present on the same snapshots. */
  val dataAsOfLabel: String? = null,
  /**
   * The Insights tab's ranked list, in its order and of every kind. Empty on a snapshot written
   * before schema 11, with no account, or when the ranking could not run.
   */
  val insights: List<WidgetInsight> = emptyList(),
  /** The strength diagram over the last 30 days. Null on a snapshot written before the block. */
  val strength: StrengthBlock? = null,
  /**
   * The plan from the day the file was written, eight days of it. Null on a snapshot written
   * before schema 19, and when the plan holds nothing in those days.
   */
  val plan: PlanBlock? = null,
  /**
   * One entry for every metric the summary card can show, in its picker's order, so a placement
   * composes its own hero and supporting row. Empty on a snapshot written before the list.
   */
  val summaryMetrics: List<SummaryEntry> = emptyList(),
  /** The metrics the card offers as its hero, in its picker's order. Empty before the list. */
  val summaryHeroes: List<String> = emptyList(),
  val chartLabels: ChartLabels = ChartLabels(),
  val chartSpans: ChartSpans = ChartSpans(),
  val plots: MeasurePlots = MeasurePlots(),
  /** The period the app's summary card covers, by the engine's period id. Null before the field. */
  val summaryPeriod: String? = null,
  /** Every period's names in the card's order. Empty before the field. */
  val periodLabels: List<PeriodLabel> = emptyList(),
) {
  /** The one a single-sport surface starts. */
  val lastRecordingType: String?
    get() = launcherShortcuts.firstOrNull()?.type

  companion object {
    /** A widget with no snapshot yet, or over an empty library, shows the prompt and no metric. */
    fun showsEmptyPrompt(snap: WidgetSnapshot?): Boolean = snap == null || snap.emptyLibrary

    fun read(context: Context): WidgetSnapshot? {
      return try {
        val file = WidgetSnapshotFile.file(context.filesDir)
        if (!file.exists()) return null
        parse(JSONObject(file.readText()))
      } catch (_: Exception) {
        null
      }
    }

    internal fun parse(root: JSONObject): WidgetSnapshot {
      val metrics = root.optJSONObject("metrics") ?: JSONObject()
      val weeklyObj = root.optJSONObject("weekly") ?: JSONObject()
      val display = root.optJSONObject("display") ?: JSONObject()
      val labels = display.optJSONObject("metricLabels") ?: JSONObject()
      val sparklines = root.optJSONObject("sparklines")

      return WidgetSnapshot(
        generatedAt = root.optLong("generatedAt", 0L),
        locale = root.optString("locale", ""),
        emptyLibrary = root.optBoolean("emptyLibrary", false),
        form = metric(metrics, "form"),
        fitness = metric(metrics, "fitness"),
        fatigue = metric(metrics, "fatigue"),
        hrv = metric(metrics, "hrv"),
        rhr = metric(metrics, "rhr"),
        rampRate = metrics.optJSONObject("rampRate")?.optDouble("value")?.takeIf { !it.isNaN() },
        weekly =
          Weekly(
            tss = weeklyObj.optInt("tss", 0),
            count = weeklyObj.optInt("count", 0),
            deltaPct = if (weeklyObj.isNull("deltaPct")) null else weeklyObj.optInt("deltaPct"),
            distanceLabel = weeklyObj.optString("distanceLabel", ""),
            durationLabel = weeklyObj.optString("durationLabel", ""),
          ),
        latest = parseLatest(root),
        impact = parseImpact(root),
        summaryCard = parseSummaryCard(root),
        summaryMetrics = parseSummaryEntries(root.optJSONArray("summaryMetrics")),
        summaryHeroes = stringArray(root.optJSONArray("summaryHeroes")),
        formHistory = parseFormHistory(root),
        impactLine = if (display.isNull("impactLine")) null else display.optString("impactLine"),
        metricLabels =
          mapOf(
            "form" to labels.optString("form", "Form"),
            "fitness" to labels.optString("fitness", "Fitness"),
            "fatigue" to labels.optString("fatigue", "Fatigue"),
            "hrv" to labels.optString("hrv", "HRV"),
            "rhr" to labels.optString("rhr", "RHR"),
            "ramp" to labels.optString("ramp", "Ramp"),
          ),
        weekLabel = display.optString("weekLabel", "Week"),
        recordLabel = display.optString("recordLabel", "Record"),
        refreshLabel = display.optString("refreshLabel", "Refresh"),
        refreshingLabel = display.optString("refreshingLabel", "Refreshing"),
        perWeekSuffix = display.optString("perWeekSuffix", "/wk"),
        formZoneLabel = optText(display, "formZone"),
        formSparkline = floatArray(sparklines?.optJSONArray("form")),
        fitnessSparkline = floatArray(sparklines?.optJSONArray("fitness")),
        fatigueSparkline = floatArray(sparklines?.optJSONArray("fatigue")),
        hrvSparkline = floatArray(sparklines?.optJSONArray("hrv")),
        recordShortcuts = parseShortcuts(root, "recordShortcuts"),
        launcherShortcuts = parseShortcuts(root, "launcherShortcuts"),
        demoLabel = optText(display, "demoLabel"),
        dataAsOf = root.optLong("dataAsOf", 0L),
        dataAsOfLabel = optText(display, "dataAsOfLabel"),
        insights = parseInsights(root),
        strength = parseStrength(root),
        plan = parsePlan(root),
        chartLabels = parseChartLabels(display),
        chartSpans = parseChartSpans(display),
        plots = parsePlots(root.optJSONObject("plots")),
        summaryPeriod = optText(root, "summaryPeriod"),
        periodLabels = parsePeriodLabels(display),
      )
    }

    private fun parsePlots(plots: JSONObject?): MeasurePlots =
      MeasurePlots(
        fitness = parsePlotOrNull(plots, "fitness"),
        fatigue = parsePlotOrNull(plots, "fatigue"),
        form = parsePlotOrNull(plots, "form"),
        hrv = parsePlotOrNull(plots, "hrv"),
      )

    /** A plot that will not parse costs that plot, never the whole snapshot. */
    private fun parsePlotOrNull(plots: JSONObject?, key: String): MeasurePlot? =
      try {
        parsePlot(plots?.optJSONObject(key))
      } catch (_: org.json.JSONException) {
        null
      }

    /**
     * A plot as the widget draws it today: its month. A snapshot that carries every period holds a
     * year of the line once and each period's days, limits and change, so the month is the tail of
     * the line it names; an older one carries the month alone.
     */
    private fun parsePlot(plot: JSONObject?): MeasurePlot? {
      if (plot == null) return null
      val line = floatArray(plot.optJSONArray("line"))
      val values = floatOrNulls(plot.optJSONArray("values"))
      val windows = plot.optJSONObject("periods")
      fun over(window: JSONObject?): MeasurePlot {
        val days = if (window == null) line.size else window.optInt("days", line.size)
        val source = window ?: plot
        return MeasurePlot(
          parseScale(source.optJSONObject("scale")),
          line.takeLast(days),
          parseChange(source.optJSONObject("change")),
          values.takeLast(days),
          span = optText(source, "span"),
        )
      }
      val every =
        windows
          ?.keys()
          ?.asSequence()
          ?.mapNotNull { id -> windows.optJSONObject(id)?.let { id to over(it) } }
          ?.toMap()
          .orEmpty()
      return (every[PLOT_PERIOD] ?: over(null)).copy(periods = every)
    }

    private fun floatOrNulls(arr: JSONArray?): List<Float?> =
      if (arr == null) emptyList()
      else List(arr.length()) { i ->
        if (arr.isNull(i)) null else arr.optDouble(i, Double.NaN).takeIf { !it.isNaN() }?.toFloat()
      }

    private fun parsePeriodLabels(display: JSONObject): List<PeriodLabel> {
      val arr = display.optJSONArray("periodLabels") ?: return emptyList()
      return (0 until arr.length()).mapNotNull { i ->
        val o = arr.optJSONObject(i) ?: return@mapNotNull null
        val id = o.optString("id", "")
        val short = o.optString("short", "")
        val long = o.optString("long", "")
        if (id.isEmpty() || short.isEmpty() || long.isEmpty()) null else PeriodLabel(id, short, long)
      }
    }

    private fun parseScale(scale: JSONObject?): PlotScale? =
      scale?.takeIf { it.has("low") && it.has("high") }?.let {
        PlotScale(it.getInt("low"), it.getInt("high"), if (it.isNull("mid")) null else it.getInt("mid"))
      }

    /** The period the widget's plots draw, by the engine's period id. */
    private const val PLOT_PERIOD = "1m"

    private fun parseChange(change: JSONObject?): PlotChange? {
      val short = change?.let { optText(it, "short") } ?: return null
      return PlotChange(short, optText(change, "words"), optText(change, "spoken"))
    }

    private fun parseChartLabels(display: JSONObject): ChartLabels {
      val c = display.optJSONObject("chartLabels") ?: return ChartLabels()
      return ChartLabels(
        fitness = optText(c, "fitness"), hrv = optText(c, "hrv"), form = optText(c, "form"))
    }

    private fun parseChartSpans(display: JSONObject): ChartSpans {
      val c = display.optJSONObject("chartSpans") ?: return ChartSpans()
      return ChartSpans(
        fitness = optText(c, "fitness"), hrv = optText(c, "hrv"), form = optText(c, "form"))
    }

    private fun parseStrength(root: JSONObject): StrengthBlock? {
      val s = root.optJSONObject("strength") ?: return null
      val windows = s.optJSONObject("windows") ?: return null
      val window = parseStrengthWindow(windows.optJSONObject("last30")) ?: return null
      val url = s.optString("url", "")
      if (url.isEmpty()) return null
      return StrengthBlock(female = s.optString("body", "") == "female", url = url, window = window)
    }

    private fun parseStrengthWindow(w: JSONObject?): StrengthWindow? {
      if (w == null) return null
      val muscles = ArrayList<StrengthMuscleShade>()
      w.optJSONArray("muscles")?.let { arr ->
        for (i in 0 until arr.length()) {
          val m = arr.optJSONObject(i) ?: continue
          val slug = m.optString("slug", "")
          if (slug.isNotEmpty()) muscles.add(StrengthMuscleShade(slug, m.optInt("shade", 0)))
        }
      }
      val top = ArrayList<StrengthTopMuscle>()
      w.optJSONArray("top")?.let { arr ->
        for (i in 0 until arr.length()) {
          val t = arr.optJSONObject(i) ?: continue
          val name = t.optString("name", "")
          if (name.isEmpty()) continue
          top.add(
            StrengthTopMuscle(
              slug = t.optString("slug", ""),
              name = name,
              setsText = t.optString("setsText", ""),
              volumeText = optText(t, "volumeText"),
              frequencyText = optText(t, "frequencyText"),
            ))
        }
      }
      return StrengthWindow(
        label = w.optString("label", ""),
        muscles = muscles,
        top = top,
        emptyText = optText(w, "emptyText"),
        bodyLabel = optText(w, "bodyLabel"),
      )
    }

    private fun parsePlan(root: JSONObject): PlanBlock? {
      val arr = root.optJSONObject("plan")?.optJSONArray("days") ?: return null
      val days = ArrayList<PlanWidgetDay>(arr.length())
      for (i in 0 until arr.length()) {
        val d = arr.optJSONObject(i) ?: continue
        val date = d.optString("date", "")
        val epochDay = PlanWidget.epochDayOf(date) ?: continue
        val entries = ArrayList<PlanWidgetEntry>()
        d.optJSONArray("entries")?.let { list ->
          for (j in 0 until list.length()) {
            val e = list.optJSONObject(j) ?: continue
            entries.add(
              PlanWidgetEntry(e.optString("sport", ""), e.optString("name", ""), optText(e, "time")))
          }
        }
        days.add(PlanWidgetDay(date, epochDay, entries, d.optInt("more", 0).coerceAtLeast(0)))
      }
      return if (days.isEmpty()) null else PlanBlock(days.sortedBy { it.epochDay })
    }

    /** A string field, or null when it is absent, JSON null or empty. */
    private fun optText(o: JSONObject, key: String): String? =
      if (o.isNull(key)) null else o.optString(key, "").takeIf { it.isNotEmpty() }

    private fun parseInsights(root: JSONObject): List<WidgetInsight> {
      val arr = root.optJSONArray("insights") ?: return emptyList()
      val out = ArrayList<WidgetInsight>(arr.length())
      for (i in 0 until arr.length()) {
        val o = arr.optJSONObject(i) ?: continue
        val title = o.optString("title", "")
        val url = o.optString("url", "")
        if (title.isEmpty() || url.isEmpty()) continue
        out.add(
          WidgetInsight(
            id = o.optString("id", ""),
            category = o.optString("category", ""),
            title = title,
            subtitle = o.optString("subtitle", ""),
            icon = o.optString("icon", ""),
            tone = o.optString("tone", "info"),
            url = url,
            toneLabel = optText(o, "toneLabel"),
          ))
      }
      return out
    }

    private fun parseShortcuts(root: JSONObject, key: String): List<RecordShortcut> {
      val arr = root.optJSONArray(key) ?: return emptyList()
      val out = ArrayList<RecordShortcut>(arr.length())
      for (i in 0 until arr.length()) {
        val o = arr.optJSONObject(i) ?: continue
        val type = o.optString("type", "")
        val url = o.optString("url", "")
        if (type.isEmpty() || url.isEmpty()) continue
        out.add(RecordShortcut(type, o.optString("label", "").ifEmpty { type }, url))
      }
      return out
    }

    private fun metric(parent: JSONObject, key: String): Metric {
      val o = parent.optJSONObject(key) ?: return Metric(0.0, "flat")
      return Metric(
        value = o.optDouble("value", 0.0),
        trendDir = o.optString("trendDir", "flat"),
        verdict = o.optString("verdict", "flat"),
        zone = optText(o, "zone"),
        delta = o.optDouble("deltaVsYesterday").takeIf { !it.isNaN() },
        text = optText(o, "text"),
        spoken = optText(o, "spoken"),
      )
    }

    private fun parseLatest(root: JSONObject): Latest? {
      if (root.isNull("latest")) return null
      val l = root.optJSONObject("latest") ?: return null
      return Latest(
        activityId = optText(l, "activityId"),
        name = l.optString("name", ""),
        distanceLabel = l.optString("distanceLabel", ""),
        durationLabel = l.optString("durationLabel", ""),
        dateLabel = l.optString("dateLabel", ""),
        tintHex = l.optString("tintHex", ""),
        isPr = l.optBoolean("isPr", false),
        trainingLoad = if (l.isNull("trainingLoad")) null else l.optInt("trainingLoad"),
        routePreview = parseRoutePreview(l),
        headline = parseHeadline(l),
        loadText = optText(l, "loadText"),
        sectionPrsText = optText(l, "sectionPrsText"),
        routeLabel = optText(l, "routeLabel"),
        prLabel = optText(l, "prLabel"),
        dateDay = if (l.has("dateDay") && !l.isNull("dateDay")) l.optLong("dateDay") else null,
        dateLabels =
          l.optJSONArray("dateLabels")?.let { a -> (0 until a.length()).map { a.optString(it, "") } }
            ?: emptyList(),
      )
    }

    private fun parseHeadline(latest: JSONObject): Headline? {
      val h = latest.optJSONObject("headline") ?: return null
      val hero = h.optString("hero", "")
      if (hero.isEmpty()) return null
      val dotsArr = h.optJSONArray("dots")
      val dots = ArrayList<AttemptDot>()
      if (dotsArr != null) {
        for (i in 0 until dotsArr.length()) {
          val d = dotsArr.optJSONObject(i) ?: continue
          dots.add(AttemptDot(current = d.optBoolean("current", false), record = d.optBoolean("record", false)))
        }
      }
      return Headline(
        kind = h.optString("kind", ""),
        label = h.optString("label", ""),
        hero = hero,
        detail = optText(h, "detail"),
        dots = dots,
      )
    }

    private fun parseRoutePreview(latest: JSONObject): RoutePreview? {
      val p = latest.optJSONObject("routePreview") ?: return null
      val arr = p.optJSONArray("points") ?: return null
      val points = ArrayList<Pair<Float, Float>>(arr.length())
      for (i in 0 until arr.length()) {
        val pair = arr.optJSONArray(i) ?: continue
        val x = pair.optDouble(0, Double.NaN)
        val y = pair.optDouble(1, Double.NaN)
        if (!x.isNaN() && !y.isNaN()) points.add(Pair(x.toFloat(), y.toFloat()))
      }
      if (points.size < 2) return null
      val aspect = p.optDouble("aspect", 1.0)
      return RoutePreview(points, if (aspect.isNaN() || aspect <= 0) 1f else aspect.toFloat())
    }

    private fun parseImpact(root: JSONObject): Impact? {
      if (root.isNull("impact")) return null
      val i = root.optJSONObject("impact") ?: return null
      val before = i.optDouble("formBefore")
      val after = i.optDouble("formAfter")
      if (before.isNaN() || after.isNaN()) return null
      return Impact(
        formBefore = before,
        formAfter = after,
        beforeText = optText(i, "formBeforeText"),
        afterText = optText(i, "formAfterText"),
        beforeZone = optText(i, "formBeforeZone"),
        afterZone = optText(i, "formAfterZone"),
        beforeZoneText = optText(i, "formBeforeZoneText"),
        afterZoneText = optText(i, "formAfterZoneText"),
        tssAdded = if (i.isNull("tssAdded")) null else i.optInt("tssAdded"),
      )
    }

    private fun parseSummaryCard(root: JSONObject): SummaryCard? {
      if (root.isNull("summaryCard")) return null
      val s = root.optJSONObject("summaryCard") ?: return null
      val hero = parseSummaryEntry(s.optJSONObject("hero")) ?: return null
      return SummaryCard(
        hero = hero,
        entries = parseSummaryEntries(s.optJSONArray("entries")),
        sparkline = s.optString("sparkline", "none"),
        heroSparkline = floatArray(s.optJSONArray("heroSparkline")),
        fatigueLine = s.optBoolean("fatigueLine", false),
      )
    }

    private fun parseFormHistory(root: JSONObject): FormHistory? {
      val h = root.optJSONObject("formHistory") ?: return null
      val values = h.optJSONArray("values") ?: return null
      val bounds = h.optJSONArray("zoneBounds") ?: return null
      if (bounds.length() != 4) return null
      return FormHistory(
        values =
          List(values.length()) { i ->
            if (values.isNull(i)) null else values.optDouble(i, Double.NaN).takeIf { !it.isNaN() }?.toFloat()
          },
        asPercent = h.optBoolean("asPercent", false),
        zoneBounds = List(4) { i -> bounds.optInt(i) },
      )
    }

    private fun parseSummaryEntries(arr: JSONArray?): List<SummaryEntry> {
      if (arr == null) return emptyList()
      val entries = ArrayList<SummaryEntry>(arr.length())
      for (i in 0 until arr.length()) {
        parseSummaryEntry(arr.optJSONObject(i))?.let { entries.add(it) }
      }
      return entries
    }

    private fun parseSummaryEntry(o: JSONObject?): SummaryEntry? {
      if (o == null) return null
      val label = o.optString("label", "")
      if (label.isEmpty()) return null
      return SummaryEntry(
        id = o.optString("id", ""),
        label = label,
        value = o.optString("value", "-"),
        trendDir = o.optString("trendDir", "flat"),
        verdict = o.optString("verdict", "flat"),
        colorKey = o.optString("colorKey", "default"),
        spoken = optText(o, "spoken"),
      )
    }

    private fun stringArray(arr: JSONArray?): List<String> {
      if (arr == null) return emptyList()
      val out = ArrayList<String>(arr.length())
      for (i in 0 until arr.length()) {
        val v = arr.optString(i, "")
        if (v.isNotEmpty()) out.add(v)
      }
      return out
    }

    private fun floatArray(arr: JSONArray?): List<Float> {
      if (arr == null) return emptyList()
      val out = ArrayList<Float>(arr.length())
      for (i in 0 until arr.length()) {
        val v = arr.optDouble(i, Double.NaN)
        if (!v.isNaN()) out.add(v.toFloat())
      }
      return out
    }
  }
}

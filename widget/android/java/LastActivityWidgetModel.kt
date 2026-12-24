package __PKG__.widget

/**
 * The form change an activity made, as the engine worded it, with the zone each side sits in. The
 * zone words say the zones where the colour dots cannot. The before zone's words are null when the
 * change stayed in one zone, so that zone is said once.
 */
data class FormChange(
  val label: String,
  val before: String,
  val after: String,
  val beforeZone: String?,
  val afterZone: String?,
  val beforeZoneText: String?,
  val afterZoneText: String?,
) {
  /** The zone words drawn under the figures: the change's two zones, or the one it stayed in. */
  val zoneLine: String?
    get() = afterZoneText?.let { after -> beforeZoneText?.let { "$it → $after" } ?: after }

  /** What a screen reader says for the row: the label, then each figure with its zone's words. */
  val spoken: String
    get() {
      val side = { figure: String, zone: String? -> listOfNotNull(figure, zone).joinToString(" ") }
      return "$label ${side(before, beforeZoneText)} → ${side(after, afterZoneText)}"
    }
}

/** The fill of an attempt dot. Neither is the sport's colour: which attempt it is goes by shape. */
enum class AttemptFill {
  EARLIER,
  RECORD,
}

/**
 * How one attempt dot is drawn. The record is a gold dot at full size and this activity carries the
 * reticle, so a record set by this activity is the reticle round the gold dot: the two marks combine
 * by shape and each keeps one meaning. Every other attempt is a small dot.
 */
data class AttemptMark(val fill: AttemptFill, val full: Boolean, val reticle: Boolean) {
  companion object {
    fun of(dot: AttemptDot): AttemptMark =
      AttemptMark(
        fill = if (dot.record) AttemptFill.RECORD else AttemptFill.EARLIER,
        full = dot.record || dot.current,
        reticle = dot.current,
      )
  }
}

/**
 * What the Last activity widget draws at one size. A null field is not drawn, so a size that has
 * no room for a line and a snapshot that has nothing for it look alike to the renderer.
 */
data class LastActivityContent(
  /** The activity's name; null where the comparison takes its place. */
  val name: String?,
  val showsRoute: Boolean,
  /** The route's name, or the word for load, above the hero. */
  val heroLabel: String?,
  val hero: String?,
  val detail: String?,
  val dots: List<AttemptDot>,
  /** Distance and time, drawn only when the snapshot has no comparison to lead with. */
  val figures: String?,
  val sectionPrs: String?,
  val load: String?,
  val form: FormChange?,
  val date: String?,
  val isPr: Boolean,
)

/**
 * What the Last activity widget draws, decided from the snapshot alone. It holds no Android type,
 * so the choices run on the JVM: which lines a size has room for and which a snapshot can fill.
 *
 * The engine words every line, so nothing here is translated or computed: the comparison the
 * activity raised leads, then the section records it set, then the load and form it moved.
 */
object LastActivityWidget {
  /**
   * One row is Short; narrow is Small; a wide one is Medium until it is tall enough for the load
   * and form rows.
   */
  fun sizeFor(widthDp: Int, heightDp: Int): SummarySize =
    when {
      SummaryWidget.isShort(heightDp) -> SummarySize.SHORT
      widthDp < 200 -> SummarySize.SMALL
      heightDp >= 180 -> SummarySize.LARGE
      else -> SummarySize.MEDIUM
    }

  /** The phone's current local day, whole days since 1970-01-01. */
  fun localToday(): Long = java.time.LocalDate.now().toEpochDay()

  fun content(
    snap: WidgetSnapshot,
    size: SummarySize,
    today: Long = localToday(),
  ): LastActivityContent? {
    val latest = snap.latest ?: return null
    val headline = latest.headline
    val leads = headline != null
    val short = size == SummarySize.SHORT
    val small = short || size == SummarySize.SMALL
    val large = size == SummarySize.LARGE
    return LastActivityContent(
      name = if (small && leads) null else latest.name,
      showsRoute = !small && latest.routePreview != null,
      // One row holds the comparison and its dots; a route's name could wrap past it.
      heroLabel = if (short) null else headline?.label?.takeIf { it.isNotEmpty() },
      hero = headline?.hero,
      detail = headline?.detail,
      dots = headline?.dots ?: emptyList(),
      figures =
        if (leads) null
        else
          listOf(latest.distanceLabel, latest.durationLabel)
            .filter { it.isNotEmpty() }
            .joinToString(" · ")
            .takeIf { it.isNotEmpty() },
      sectionPrs = if (short) null else latest.sectionPrsText,
      // The load is the hero when there is no ranking, so it is not said twice.
      load = if (large && headline?.kind != "load") latest.loadText else null,
      form = if (large) formChange(snap) else null,
      date =
        if (!short && (small || large || !leads)) latest.dayWord(today).takeIf { it.isNotEmpty() }
        else null,
      isPr = latest.isPr,
    )
  }

  private fun formChange(snap: WidgetSnapshot): FormChange? {
    val impact = snap.impact ?: return null
    val before = impact.beforeText ?: return null
    val after = impact.afterText ?: return null
    // The engine words the zone after the activity; the zone before is said only when the change
    // moved the form from one zone to another, as the iOS line does.
    val afterZoneText = impact.afterZoneText?.takeIf { it.isNotEmpty() }
    return FormChange(
      label = snap.metricLabels["form"] ?: "Form",
      before = before,
      after = after,
      beforeZone = impact.beforeZone,
      afterZone = impact.afterZone,
      beforeZoneText =
        impact.beforeZoneText?.takeIf {
          afterZoneText != null && it.isNotEmpty() && impact.beforeZone != impact.afterZone
        },
      afterZoneText = afterZoneText,
    )
  }
}

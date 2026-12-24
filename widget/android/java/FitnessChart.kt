package __PKG__.widget

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Typeface
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Renders the summary charts to a Bitmap for RemoteViews: one measure's monotone-cubic line
 * between the limits the snapshot carries for it, with a y-axis rail so the scale is readable,
 * and a per-day form zone chart. Values are oldest-first.
 */
object FitnessChart {
  /** What the trend chart paints with: its lines, fatigue's dash in dp, the gridlines and the labels. */
  data class ChartColors(
    val fitness: Int,
    val fatigue: Int,
    val fatigueDashDp: List<Float>,
    val axisText: Int,
    val grid: Int,
    val labelFace: Typeface,
  )

  /** What the form chart paints with: a fill per zone key at the band alpha, the line and the labels. */
  data class ZoneColors(
    val zones: Map<String, Int>,
    val bandOpacity: Float,
    val line: Int,
    val axisText: Int,
    val labelFace: Typeface,
  )

  /**
   * Form per day over its five zones: each zone is a faint band between its bounds, the bounds
   * are labelled in the left gutter, and the line breaks across a day with no value.
   */
  fun formZonesBitmap(
    chart: FormZoneChart,
    widthPx: Int,
    heightPx: Int,
    density: Float,
    labelPx: Float,
    colors: ZoneColors,
  ): Bitmap {
    val w = max(1, widthPx)
    val h = max(1, heightPx)
    val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bmp)

    val text =
      Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = colors.axisText
        textSize = labelPx
        typeface = colors.labelFace
      }
    val bounds = chart.bands.dropLast(1).map { it.to }
    val gutter = (bounds.maxOfOrNull { text.measureText(it.roundToInt().toString()) } ?: 0f) + 4f * density
    val plot =
      Plot(
        left = gutter,
        top = 0f,
        right = w.toFloat(),
        bottom = h.toFloat(),
        domainMin = chart.min,
        domainMax = chart.max,
      )

    for (band in chart.bands) {
      val fill =
        Paint().apply {
          color = colors.zones[band.zone] ?: colors.axisText
          alpha = (colors.bandOpacity * 255f).roundToInt()
        }
      canvas.drawRect(plot.left, plot.yOf(band.to), plot.right, plot.yOf(band.from), fill)
    }

    val textH = text.fontMetrics.let { it.descent - it.ascent }
    for (bound in bounds) {
      val label = bound.roundToInt().toString()
      val baseline = (plot.yOf(bound) + textH / 2f - text.fontMetrics.descent).coerceIn(textH, h - 1f)
      canvas.drawText(label, gutter - 4f * density - text.measureText(label), baseline, text)
    }

    val step = if (chart.values.size > 1) (plot.right - plot.left) / (chart.values.size - 1) else 0f
    // A day with no value breaks the line, so each run of measured days is drawn on its own.
    val runs = ArrayList<MutableList<Pair<Float, Float>>>()
    var run: MutableList<Pair<Float, Float>>? = null
    chart.values.forEachIndexed { i, value ->
      if (value == null) {
        run = null
        return@forEachIndexed
      }
      val point = Pair(plot.left + i * step, plot.yOf(value))
      val open = run
      if (open == null) {
        run = mutableListOf(point).also { runs.add(it) }
      } else {
        open.add(point)
      }
    }
    val stroke = linePaint(colors.line, ChartStroke.solid(density))
    for (points in runs) {
      if (points.size == 1) {
        canvas.drawPoint(points[0].first, points[0].second, stroke)
        continue
      }
      val path = Path().apply { moveTo(points[0].first, points[0].second) }
      for (p in points.drop(1)) path.lineTo(p.first, p.second)
      canvas.drawPath(path, stroke)
    }
    return bmp
  }

  /** The plot height, in dp, from which the midpoint gets its gridline and label. */
  const val MID_FROM_DP = 64

  /**
   * One measure: gridlines and labels at both limits of [scale], and at its midpoint from
   * [MID_FROM_DP] of plot height, the line between them and a dot on today. No fill. [dashed]
   * strokes it as fatigue is stroked beside fitness.
   */
  fun lineBitmap(
    values: List<Float>,
    scale: PlotScale,
    lineColor: Int,
    widthPx: Int,
    heightPx: Int,
    density: Float,
    labelPx: Float,
    colors: ChartColors,
    dashed: Boolean = false,
  ): Bitmap {
    val w = max(1, widthPx)
    val h = max(1, heightPx)
    val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    if (values.size < 2 || scale.high <= scale.low) return bmp
    val canvas = Canvas(bmp)

    val plot = layoutPlot(canvas, w, h, density, labelPx, colors, scale)
    val stroke =
      if (dashed) ChartStroke.fatigue(density, colors.fatigueDashDp) else ChartStroke.solid(density)
    drawLine(canvas, plot, values, lineColor, stroke)
    val dot = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = lineColor }
    canvas.drawCircle(plot.right, plot.yOf(values.last()), stroke.width * 1.6f, dot)
    return bmp
  }

  // Plot geometry plus the y domain (buffered like the feed chart so a line at the
  // extremes isn't clipped).
  private class Plot(
    val left: Float,
    val top: Float,
    val right: Float,
    val bottom: Float,
    val domainMin: Float,
    val domainMax: Float,
  ) {
    fun yOf(v: Float): Float = top + (1f - (v - domainMin) / (domainMax - domainMin)) * (bottom - top)
  }

  // Draws the axis rail (gridlines + value labels in the left gutter) at the scale's limits and
  // its midpoint, and returns the remaining plot rect. The domain is the scale itself.
  private fun layoutPlot(
    canvas: Canvas,
    w: Int,
    h: Int,
    density: Float,
    labelPx: Float,
    colors: ChartColors,
    scale: PlotScale,
  ): Plot {
    val text =
      Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = colors.axisText
        textSize = labelPx
        typeface = colors.labelFace
      }
    val grid =
      Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = colors.grid
        strokeWidth = 1f
      }

    val textH = text.fontMetrics.let { it.descent - it.ascent }
    val ticks = listOf(scale.high, scale.low)
    val gutter = ticks.maxOf { text.measureText(it.toString()) } + 4f * density
    // Room for the line's stroke and the dot at each limit, and for half a label top and bottom.
    val pad = max(3f * density, textH / 2f)
    val plot =
      Plot(
        left = gutter,
        top = pad,
        right = w - 3f * density,
        bottom = h - pad,
        domainMin = scale.low.toFloat(),
        domainMax = scale.high.toFloat(),
      )

    val showMid = scale.mid != null && (plot.bottom - plot.top) / density >= MID_FROM_DP
    val shown = if (showMid) ticks + scale.mid!! else ticks
    for (value in shown) {
      val label = value.toString()
      val y = plot.yOf(value.toFloat())
      canvas.drawLine(plot.left, y, plot.right, y, grid)
      val baseline = (y + textH / 2f - text.fontMetrics.descent).coerceIn(textH * 0.8f, h - 2f)
      canvas.drawText(label, gutter - 4f * density - text.measureText(label), baseline, text)
    }
    return plot
  }

  private fun xPositions(plot: Plot, n: Int): FloatArray {
    val step = (plot.right - plot.left) / (n - 1)
    return FloatArray(n) { plot.left + it * step }
  }

  private fun drawLine(
    canvas: Canvas,
    plot: Plot,
    values: List<Float>,
    colorInt: Int,
    stroke: ChartStroke.Stroke,
  ) {
    val xs = xPositions(plot, values.size)
    val ys = FloatArray(values.size) { plot.yOf(values[it]) }
    canvas.drawPath(monotonePath(xs, ys), linePaint(colorInt, stroke))
  }

  private fun linePaint(colorInt: Int, stroke: ChartStroke.Stroke): Paint =
    Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = colorInt
      style = Paint.Style.STROKE
      strokeWidth = stroke.width
      strokeCap = Paint.Cap.ROUND
      strokeJoin = Paint.Join.ROUND
      stroke.dash?.let { pathEffect = DashPathEffect(it.toFloatArray(), 0f) }
    }

  // d3-shape curveMonotoneX port, so the widget curve matches the in-app chart.
  private fun sign(x: Float) = if (x < 0f) -1f else 1f

  private fun slope3(x0: Float, y0: Float, x1: Float, y1: Float, x2: Float, y2: Float): Float {
    val h0 = x1 - x0
    val h1 = x2 - x1
    val s0 = (y1 - y0) / if (h0 != 0f) h0 else Float.MIN_VALUE
    val s1 = (y2 - y1) / if (h1 != 0f) h1 else Float.MIN_VALUE
    val p = (s0 * h1 + s1 * h0) / (h0 + h1)
    val m = (sign(s0) + sign(s1)) * minOf(abs(s0), abs(s1), 0.5f * abs(p))
    return if (m.isFinite()) m else 0f
  }

  private fun slope2(x0: Float, y0: Float, x1: Float, y1: Float, t: Float): Float {
    val h = x1 - x0
    return if (h != 0f) (3f * (y1 - y0) / h - t) / 2f else t
  }

  private fun bezier(path: Path, x0: Float, y0: Float, x1: Float, y1: Float, t0: Float, t1: Float) {
    val dx = (x1 - x0) / 3f
    path.cubicTo(x0 + dx, y0 + dx * t0, x1 - dx, y1 - dx * t1, x1, y1)
  }

  private fun monotonePath(xs: FloatArray, ys: FloatArray): Path {
    val n = xs.size
    val path = Path()
    path.moveTo(xs[0], ys[0])
    if (n == 2) {
      path.lineTo(xs[1], ys[1])
      return path
    }
    var t0 = 0f
    for (i in 2 until n) {
      val t1 = slope3(xs[i - 2], ys[i - 2], xs[i - 1], ys[i - 1], xs[i], ys[i])
      val start = if (i == 2) slope2(xs[0], ys[0], xs[1], ys[1], t1) else t0
      bezier(path, xs[i - 2], ys[i - 2], xs[i - 1], ys[i - 1], start, t1)
      t0 = t1
    }
    bezier(
      path, xs[n - 2], ys[n - 2], xs[n - 1], ys[n - 1], t0,
      slope2(xs[n - 2], ys[n - 2], xs[n - 1], ys[n - 1], t0))
    return path
  }
}

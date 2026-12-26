package com.veloq.widget

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Scenario: the Summary widget draws the app's summary card at three sizes, and a placed widget
 * may be configured with a hero, a sparkline setting and a supporting row of its own.
 *
 * Expected behaviour: the supporting row lists the card's entries in the card's order, Small
 * shows none, a widget following the card draws exactly what the snapshot carries, a chosen hero
 * moves the card's own hero into the row rather than losing it, the picker offers the card's own
 * hero list, and a snapshot with no card draws the metrics every snapshot has.
 */
class SummaryWidgetTest {
  private fun entry(id: String, label: String, value: String = "1"): JSONObject =
    JSONObject()
      .put("id", id)
      .put("label", label)
      .put("value", value)
      .put("trendDir", "up")
      .put("verdict", "improved")
      .put("colorKey", "default")

  private fun metric(value: Double, zone: String? = null): JSONObject =
    JSONObject().put("value", value).put("trendDir", "down").put("verdict", "declined").apply {
      zone?.let { put("zone", it) }
    }

  private fun card(hero: String, vararg supporting: Pair<String, String>, sparkline: String = "fitnessForm"): JSONObject =
    JSONObject()
      .put("hero", entry(hero, hero.uppercase()))
      .put("entries", JSONArray().apply { supporting.forEach { put(entry(it.first, it.second)) } })
      .put("sparkline", sparkline)
      .put("heroSparkline", JSONArray(listOf(1, 2, 3)))

  private fun snapshot(card: JSONObject?, extra: JSONObject.() -> Unit = {}): WidgetSnapshot {
    val root =
      JSONObject()
        .put("emptyLibrary", false)
        .put(
          "metrics",
          JSONObject()
            .put("form", metric(-12.0, "greyZone"))
            .put("fitness", metric(60.0))
            .put("fatigue", metric(72.0))
            .put("hrv", metric(48.0))
            .put("rhr", metric(51.0)),
        )
        .put(
          "display",
          JSONObject()
            .put("formZone", "Grey zone")
            .put(
              "metricLabels",
              JSONObject()
                .put("form", "Form")
                .put("fitness", "Fitness")
                .put("fatigue", "Fatigue")
                .put("hrv", "HRV")
                .put("rhr", "RHR"),
            ),
        )
        .put("summaryHeroes", JSONArray(listOf("fitness", "form", "hrv", "weekHours")))
        .put(
          "summaryMetrics",
          JSONArray()
            .put(entry("hrv", "HRV", "48"))
            .put(entry("rhr", "RHR", "51"))
            .put(entry("weekHours", "Week", "6h"))
            .put(entry("weekCount", "Activities", "5"))
            .put(entry("ftp", "FTP", "280"))
            .put(entry("thresholdPace", "Pace", "4:30"))
            .put(entry("fitness", "Fitness", "60").put("colorKey", "blue"))
            .put(
              entry("form", "Form", "-12")
                .put("trendDir", "down")
                .put("verdict", "declined")
                .put("colorKey", "formZone"),
            )
            .put(entry("weight", "Weight", "72.4kg")),
        )
        .put(
          "sparklines",
          JSONObject()
            .put("fitness", JSONArray(listOf(50, 52, 55)))
            .put("fatigue", JSONArray(listOf(60, 66, 70)))
            .put("hrv", JSONArray(listOf(44, 46, 48)))
            .put("form", JSONArray(listOf(-10, -14, -12))),
        )
    card?.let { root.put("summaryCard", it) }
    root.extra()
    return WidgetSnapshot.parse(root)
  }

  private fun hero(id: String) = SummaryPlacement(hero = id)

  private val followCard = SummaryPlacement()

  private val ftpCard =
    card(
      "fitness",
      "hrv" to "HRV",
      "rhr" to "RHR",
      "weekHours" to "Week",
      "ftp" to "FTP",
    )

  @Test
  fun the_size_follows_the_cells_the_host_reports() {
    assertEquals(SummarySize.SMALL, SummaryWidget.sizeFor(110, 110))
    assertEquals(SummarySize.SMALL, SummaryWidget.sizeFor(199, 400))
    assertEquals(SummarySize.SMALL, SummaryWidget.sizeFor(250, 110))
    assertEquals(SummarySize.SMALL, SummaryWidget.sizeFor(299, 199))
    assertEquals(SummarySize.MEDIUM, SummaryWidget.sizeFor(300, 110))
    assertEquals(SummarySize.MEDIUM, SummaryWidget.sizeFor(437, 199))
    assertEquals(SummarySize.LARGE, SummaryWidget.sizeFor(250, 200))
    assertEquals(SummarySize.SMALL, SummaryWidget.sizeFor(0, 0))
  }

  @Test
  fun a_placement_one_row_tall_is_short_at_any_width() {
    assertEquals(SummarySize.SHORT, SummaryWidget.sizeFor(130, 51))
    assertEquals(SummarySize.SHORT, SummaryWidget.sizeFor(276, 51))
    assertEquals(SummarySize.SHORT, SummaryWidget.sizeFor(276, 99))
    assertEquals(SummarySize.SMALL, SummaryWidget.sizeFor(276, 100))
    assertEquals(SummarySize.SMALL, SummaryWidget.sizeFor(130, 117))
  }

  @Test
  fun one_row_tall_draws_refresh_from_200dp_wide() {
    for (width in listOf(0, 110, 130, 199)) assertFalse(SummaryWidget.showsRefresh(width))
    for (width in listOf(200, 250, 276)) assertTrue(SummaryWidget.showsRefresh(width))
  }

  @Test
  fun the_chosen_figures_are_the_cards_four_labels_in_order() {
    val snap = snapshot(ftpCard)
    val drawn = SummaryWidget.card(snap, followCard)
    assertEquals(listOf("HRV", "RHR", "Week", "FTP"), SummaryWidget.figures(drawn).map { it.label })
    assertEquals("FITNESS", drawn.hero.label)
  }

  @Test
  fun a_card_with_fewer_than_four_entries_shows_only_those() {
    val snap = snapshot(card("fitness", "hrv" to "HRV", "rhr" to "RHR"))
    val drawn = SummaryWidget.card(snap, followCard)
    assertEquals(listOf("HRV", "RHR"), SummaryWidget.figures(drawn).map { it.label })
  }

  /**
   * Scenario: the list beside the plot leads with fatigue and form, so a chosen figure that is
   * one of them would be drawn twice.
   *
   * Expected behaviour: the figures leave out what the list leads with and the headline itself.
   */
  @Test
  fun the_figures_leave_out_the_rows_the_list_leads_with() {
    val snap = snapshot(card("fitness", "fatigue" to "Fatigue", "form" to "Form", "hrv" to "HRV"))
    assertEquals(listOf("HRV"), SummaryWidget.figures(SummaryWidget.card(snap, followCard)).map { it.label })
  }

  @Test
  fun following_the_card_and_a_hero_the_card_does_not_offer_draw_the_snapshots_card() {
    val snap = snapshot(ftpCard)
    for (choice in listOf(null, "summary", "weekHours", "", "fatigue", "rhr")) {
      assertEquals("choice $choice", snap.summaryCard, SummaryWidget.card(snap, SummaryPlacement(hero = choice)))
    }
  }

  @Test
  fun a_chosen_hero_takes_the_snapshots_reading_and_labels() {
    val snap = snapshot(ftpCard)
    val drawn = SummaryWidget.card(snap, hero("form"))
    assertEquals("form", drawn.hero.id)
    assertEquals("Form", drawn.hero.label)
    assertEquals("-12", drawn.hero.value)
    assertEquals("down", drawn.hero.trendDir)
    assertEquals("declined", drawn.hero.verdict)
    assertEquals("formZone", drawn.hero.colorKey)
  }

  @Test
  fun a_chosen_hero_moves_the_cards_hero_into_the_row_and_never_repeats_itself() {
    val snap = snapshot(ftpCard)
    val drawn = SummaryWidget.card(snap, hero("hrv"))
    assertEquals("HRV", drawn.hero.label)
    assertEquals(
      listOf("FITNESS", "RHR", "Week", "FTP"),
      SummaryWidget.figures(drawn).map { it.label },
    )
  }

  @Test
  fun a_chosen_hero_the_card_already_leads_with_changes_nothing() {
    val snap = snapshot(ftpCard)
    assertEquals(snap.summaryCard, SummaryWidget.card(snap, hero("fitness")))
  }

  @Test
  fun only_an_hrv_hero_draws_the_hrv_line() {
    val snap = snapshot(ftpCard)
    assertEquals("hrv", SummaryWidget.card(snap, hero("hrv")).sparkline)
    assertEquals("fitnessForm", SummaryWidget.card(snap, hero("form")).sparkline)
  }

  @Test
  fun a_week_hero_draws_no_plot_even_where_the_card_shows_one() {
    val snap = snapshot(ftpCard)
    val drawn = SummaryWidget.card(snap, hero("weekHours"))
    assertEquals("weekHours", drawn.hero.id)
    assertEquals("none", drawn.sparkline)
    assertTrue(drawn.heroSparkline.isEmpty())
    assertEquals(SummaryChart.None, SummaryWidget.chart(snap, drawn))
  }

  @Test
  fun a_card_that_hides_its_sparkline_keeps_it_hidden_under_a_chosen_hero() {
    val snap = snapshot(card("fitness", "hrv" to "HRV", sparkline = "none"))
    assertEquals("none", SummaryWidget.card(snap, hero("form")).sparkline)
    assertEquals(SummaryChart.None, SummaryWidget.chart(snap, SummaryWidget.card(snap, hero("form"))))
  }

  @Test
  fun a_placement_choosing_four_supporting_metrics_draws_those_labels_in_that_order_at_medium() {
    val snap = snapshot(ftpCard)
    val placement = SummaryPlacement(supporting = listOf("weight", "ftp", "thresholdPace", "weekHours"))
    val drawn = SummaryWidget.card(snap, placement)
    assertEquals("FITNESS", drawn.hero.label)
    assertEquals(
      listOf("Weight", "FTP", "Pace", "Week"),
      SummaryWidget.figures(drawn).map { it.label },
    )
    assertEquals(listOf("72.4kg", "280", "4:30", "6h"), drawn.entries.map { it.value })
  }

  @Test
  fun a_supporting_row_drops_repeats_and_metrics_the_snapshot_lacks_and_stops_at_four() {
    val snap = snapshot(ftpCard)
    val placement =
      SummaryPlacement(
        supporting = listOf("ftp", "css", "ftp", "hrv", "rhr", "weekCount", "weight"),
      )
    assertEquals(
      listOf("FTP", "HRV", "RHR", "Activities"),
      SummaryWidget.figures(SummaryWidget.card(snap, placement)).map { it.label },
    )
  }

  @Test
  fun a_hero_and_a_supporting_row_compose_together() {
    val snap = snapshot(ftpCard)
    val drawn = SummaryWidget.card(snap, SummaryPlacement(hero = "hrv", supporting = listOf("weight", "form")))
    assertEquals("hrv", drawn.hero.id)
    assertEquals(listOf("Weight", "Form"), drawn.entries.map { it.label })
  }

  @Test
  fun the_sparkline_setting_overrides_the_cards_either_way() {
    val shown = snapshot(ftpCard)
    val hidden = SummaryWidget.card(shown, SummaryPlacement(sparkline = false))
    assertEquals("none", hidden.sparkline)
    assertEquals(SummaryChart.None, SummaryWidget.chart(shown, hidden))

    val off = snapshot(card("fitness", "hrv" to "HRV", sparkline = "none"))
    val forced = SummaryWidget.card(off, SummaryPlacement(sparkline = true))
    assertEquals("fitnessForm", forced.sparkline)
    assertEquals(
      SummaryChart.Line("fitness", listOf(50f, 52f, 55f), PlotScale(48, 58, 53)),
      SummaryWidget.chart(off, forced),
    )
    val hrv = SummaryWidget.card(off, SummaryPlacement(hero = "hrv", sparkline = true))
    assertEquals(
      SummaryChart.Line("hrv", listOf(44f, 46f, 48f), PlotScale(36, 56, 46)),
      SummaryWidget.chart(off, hrv),
    )
  }

  @Test
  fun the_pickers_hero_rows_are_the_snapshots_card_hero_list() {
    val snap = snapshot(ftpCard)
    assertEquals(listOf("fitness", "form", "hrv", "weekHours"), snap.summaryHeroes)
    assertEquals(snap.summaryHeroes, SummaryWidget.heroChoices(snap).map { it.id })
    assertEquals(listOf("Fitness", "Form", "HRV", "Week"), SummaryWidget.heroChoices(snap).map { it.label })
  }

  @Test
  fun the_pickers_supporting_rows_are_every_metric_the_snapshot_carries_in_its_order() {
    val snap = snapshot(ftpCard)
    assertEquals(
      listOf("hrv", "rhr", "weekHours", "weekCount", "ftp", "thresholdPace", "fitness", "form", "weight"),
      SummaryWidget.supportingChoices(snap).map { it.id },
    )
    assertEquals("Pace", SummaryWidget.supportingChoices(snap)[5].label)
  }

  @Test
  fun a_snapshot_written_before_the_hero_list_offers_no_hero_and_follows_the_card() {
    val snap = snapshot(ftpCard) { remove("summaryHeroes") }
    assertTrue(snap.summaryHeroes.isEmpty())
    assertTrue(SummaryWidget.heroChoices(snap).isEmpty())
    assertEquals(snap.summaryCard, SummaryWidget.card(snap, hero("form")))
  }

  @Test
  fun a_snapshot_with_no_card_draws_form_over_the_metrics_every_snapshot_has() {
    val snap = snapshot(null)
    val drawn = SummaryWidget.card(snap, followCard)
    assertEquals("Form", drawn.hero.label)
    assertEquals(
      listOf("Fitness", "Fatigue", "HRV", "RHR"),
      drawn.entries.map { it.label },
    )
  }

  @Test
  fun the_fitness_chart_draws_fitness_alone_and_the_hrv_chart_its_own() {
    val snap = snapshot(ftpCard)
    val fitness = SummaryWidget.chart(snap, SummaryWidget.card(snap, followCard))
    assertEquals(SummaryChart.Line("fitness", listOf(50f, 52f, 55f), PlotScale(48, 58, 53)), fitness)

    val chosen = SummaryWidget.chart(snap, SummaryWidget.card(snap, hero("hrv")))
    assertEquals(SummaryChart.Line("hrv", listOf(44f, 46f, 48f), PlotScale(36, 56, 46)), chosen)

    val hrvCard = snapshot(card("hrv", "rhr" to "RHR", sparkline = "hrv"))
    assertEquals(
      SummaryChart.Line("hrv", listOf(1f, 2f, 3f), PlotScale(0, 20, 10)),
      SummaryWidget.chart(hrvCard, SummaryWidget.card(hrvCard, followCard)),
    )
  }

  private fun withFatigueWide(): JSONObject.() -> Unit = {
    put(
      "sparklines",
      JSONObject()
        .put("fitness", JSONArray(listOf(30, 33, 36)))
        .put("fatigue", JSONArray(listOf(17, 40, 61))),
    )
  }

  @Test
  fun a_fitness_chart_is_one_series_on_the_scale_the_snapshot_carries() {
    val snap = snapshot(card("fitness")) {
      withFatigueWide()()
      put(
        "plots",
        JSONObject().put(
          "fitness",
          JSONObject()
            .put("scale", JSONObject().put("low", 27).put("high", 37).put("mid", 32))
            .put("line", JSONArray(listOf(30.2, 33.0, 35.6))),
        ),
      )
    }
    val chart = SummaryWidget.chart(snap, SummaryWidget.card(snap, followCard))
    assertEquals(SummaryChart.Line("fitness", listOf(30.2f, 33f, 35.6f), PlotScale(27, 37, 32)), chart)
  }

  @Test
  fun a_snapshot_with_no_scale_draws_fitness_alone_on_the_fallback_scale() {
    val snap = snapshot(card("fitness"), withFatigueWide())
    val chart = SummaryWidget.chart(snap, SummaryWidget.card(snap, followCard)) as SummaryChart.Line
    assertEquals(listOf(30f, 33f, 36f), chart.values)
    assertTrue(chart.scale.low <= 30 && chart.scale.high >= 36)
    assertTrue(chart.scale.high - chart.scale.low <= 10)
  }

  @Test
  fun the_fallback_scale_follows_the_engines_rule() {
    assertEquals(PlotScale(28, 38, 33), SummaryWidget.plotScale(listOf(30f, 33f, 36f), 10))
    assertEquals(PlotScale(0, 10, 5), SummaryWidget.plotScale(listOf(1f, 3f), 10))
    assertEquals(PlotScale(40, 61, null), SummaryWidget.plotScale(listOf(40f, 60.4f), 10))
    assertEquals(PlotScale(-5, 5, 0), SummaryWidget.plotScale(listOf(-5f, 5f), 10))
    assertNull(SummaryWidget.plotScale(emptyList(), 10))
  }

  @Test
  fun a_series_of_one_point_draws_no_chart() {
    val snap = snapshot(ftpCard) {
      put("sparklines", JSONObject().put("fitness", JSONArray(listOf(50))).put("fatigue", JSONArray(listOf(60))))
    }
    assertEquals(SummaryChart.None, SummaryWidget.chart(snap, SummaryWidget.card(snap, followCard)))
  }

  @Test
  fun the_form_hero_names_its_zone_and_no_other_hero_does() {
    val snap = snapshot(ftpCard)
    assertEquals("Form · Grey zone", SummaryWidget.hero(snap, SummaryWidget.card(snap, hero("form"))).name)
    assertEquals("FITNESS", SummaryWidget.hero(snap, SummaryWidget.card(snap, followCard)).name)
  }

  @Test
  fun the_snapshot_keeps_form_days_with_no_value_as_gaps() {
    val snap =
      snapshot(ftpCard) {
        put(
          "formHistory",
          JSONObject()
            .put("values", JSONArray("[-12, null, 3]"))
            .put("asPercent", true)
            .put("zoneBounds", JSONArray(listOf(-30, -10, 5, 25))),
        )
      }
    val history = snap.formHistory
    assertNotNull(history)
    assertEquals(listOf(-12f, null, 3f), history!!.values)
    assertEquals(listOf(-30, -10, 5, 25), history.zoneBounds)
    assertTrue(history.asPercent)
  }

  @Test
  fun a_snapshot_before_the_form_history_has_none() {
    assertNull(snapshot(ftpCard).formHistory)
    assertNull(SummaryWidget.formZones(snapshot(ftpCard)))
  }

  @Test
  fun the_form_chart_bands_run_from_high_risk_up_to_transition_and_hold_every_value() {
    val snap =
      snapshot(ftpCard) {
        put(
          "formHistory",
          JSONObject()
            .put("values", JSONArray("[-45, -12, null, 3, 40]"))
            .put("asPercent", false)
            .put("zoneBounds", JSONArray(listOf(-30, -10, 5, 25))),
        )
      }
    val chart = SummaryWidget.formZones(snap)!!
    assertEquals(
      listOf("highRisk", "optimal", "greyZone", "fresh", "transition"),
      chart.bands.map { it.zone },
    )
    assertEquals(listOf(-30f, -10f, 5f, 25f), chart.bands.dropLast(1).map { it.to })
    assertEquals(chart.min, chart.bands.first().from)
    assertEquals(chart.max, chart.bands.last().to)
    assertTrue(chart.min <= -45f && chart.max >= 40f)
    assertEquals(listOf(-45f, -12f, null, 3f, 40f), chart.values)
  }

  @Test
  fun the_form_chart_keeps_every_zone_in_view_when_the_values_sit_in_one() {
    val snap =
      snapshot(ftpCard) {
        put(
          "formHistory",
          JSONObject()
            .put("values", JSONArray("[0, 1, 2]"))
            .put("asPercent", false)
            .put("zoneBounds", JSONArray(listOf(-30, -10, 5, 25))),
        )
      }
    val chart = SummaryWidget.formZones(snap)!!
    assertTrue(chart.min < -30f && chart.max > 25f)
  }

  @Test
  fun a_form_history_with_fewer_than_two_values_draws_no_chart() {
    val snap =
      snapshot(ftpCard) {
        put(
          "formHistory",
          JSONObject()
            .put("values", JSONArray("[null, 4, null]"))
            .put("asPercent", false)
            .put("zoneBounds", JSONArray(listOf(-30, -10, 5, 25))),
        )
      }
    assertNull(SummaryWidget.formZones(snap))
  }

  @Test
  fun a_form_history_with_the_wrong_number_of_bounds_draws_no_chart() {
    val snap =
      snapshot(ftpCard) {
        put(
          "formHistory",
          JSONObject()
            .put("values", JSONArray("[1, 2, 3]"))
            .put("asPercent", false)
            .put("zoneBounds", JSONArray(listOf(-30, -10))),
        )
      }
    assertNull(snap.formHistory)
  }

  @Test
  fun the_trend_arrows_are_the_engine_glyphs_with_flat_drawn_as_a_right_arrow() {
    assertEquals("↑", SummaryWidget.trendArrow("up"))
    assertEquals("↓", SummaryWidget.trendArrow("down"))
    assertEquals("→", SummaryWidget.trendArrow("flat"))
  }

  @Test
  fun a_direction_the_widget_does_not_know_draws_flat() {
    assertEquals("→", SummaryWidget.trendArrow(""))
    assertEquals("→", SummaryWidget.trendArrow("sideways"))
  }

  private fun withSpans(): JSONObject.() -> Unit = {
    getJSONObject("display").put(
      "chartSpans",
      JSONObject()
        .put("fitness", "3 days")
        .put("hrv", "3 days")
        .put("form", "42 days"),
    )
  }

  @Test
  fun the_form_chart_names_itself_todays_zone_and_its_span() {
    val snap = snapshot(card("form"), withSpans())
    assertEquals(
      FormChartCaption(title = "Form", zone = "Grey zone", span = "42 days"),
      SummaryWidget.formCaption(snap),
    )
  }

  private val words =
    SummaryWords(
      value = "36",
      change = "+6",
      period = "30 days",
      name = "Fitness",
      age = "now",
      fatigueName = "Fatigue",
      fatigueValue = "43",
      formName = "Form",
      formZone = "Grey zone",
    )

  /**
   * Scenario: the owner's square is 141 x 158 dp, where the name broke over two lines and the plot
   * was held to 40 dp under an empty band, and some readers use large text.
   *
   * Expected behaviour: the square keeps a plot of at least 40 dp at every text size, giving lines
   * way before the plot does.
   */
  @Test
  fun the_square_keeps_a_plot_of_at_least_40dp_at_141_by_158_at_every_text_size() {
    for (scale in listOf(1f, 1.3f, 1.5f)) {
      val g = SummaryWidget.geometry(141, 158, SummaryAsk(fontScale = scale), words)
      assertEquals(SummarySize.SMALL, g.size)
      assertTrue("at $scale the plot is ${g.plotDp}", g.plotDp >= 40)
    }
    assertEquals(61, SummaryWidget.geometry(141, 158, SummaryAsk(), words).plotDp)
  }

  @Test
  fun the_large_column_at_240_by_280_lists_fatigue_the_chosen_figures_and_the_form_chart() {
    val g = SummaryWidget.geometry(240, 280, SummaryAsk(figures = 4), words)
    assertEquals(SummarySize.LARGE, g.size)
    assertEquals(FatigueShown.NUMBER, g.fatigue)
    assertEquals(4, g.figures)
    assertTrue("form chart ${g.formChartDp}", g.formChartDp >= SummaryWidget.formChartMin(1f))
    assertEquals(54, g.plotDp)
  }

  /**
   * Scenario: the owner's wide box is about 437 x 184 dp, where the full-width plot under the
   * head drew about 25 to 35 dp tall.
   *
   * Expected behaviour: the plot takes the left half under the headline at 90 dp or more, and the
   * right half lists fatigue, form with its zone and the chosen figures.
   */
  @Test
  fun the_wide_plot_at_437_by_184_is_at_least_90dp_beside_the_list() {
    val g = SummaryWidget.geometry(437, 184, SummaryAsk(figures = 2), words)
    assertEquals(SummarySize.MEDIUM, g.size)
    assertTrue("plot ${g.plotDp}", g.plotDp >= 90)
    assertEquals(listOf("fatigue", "form", "fig0", "fig1"), g.rows)
    assertEquals(FatigueShown.NUMBER, g.fatigue)
  }

  @Test
  fun four_figures_fit_the_wide_box_at_437_by_184_and_the_last_go_first_at_110_tall() {
    assertEquals(
      listOf("fatigue", "form", "fig0", "fig1", "fig2", "fig3"),
      SummaryWidget.geometry(437, 184, SummaryAsk(figures = 4), words).rows,
    )
    assertEquals(
      listOf("fatigue", "form"),
      SummaryWidget.geometry(375, 110, SummaryAsk(figures = 4), words).rows,
    )
  }

  private fun withPlots(change: Boolean = true): JSONObject.() -> Unit = {
    put(
      "plots",
      JSONObject()
        .put(
          "fitness",
          JSONObject()
            .put("scale", JSONObject().put("low", 27).put("high", 37).put("mid", 32))
            .put("line", JSONArray(listOf(30.2, 33.0, 35.6)))
            .apply {
              if (change) {
                put(
                  "change",
                  JSONObject()
                    .put("short", "+6")
                    .put("words", "+6 in 30 days")
                    .put("spoken", "Fitness +6 over 30 days"),
                )
              }
            },
        )
        .put(
          "fatigue",
          JSONObject()
            .put("scale", JSONObject().put("low", 17).put("high", 61))
            .put("line", JSONArray(listOf(17.4, 40.0, 60.8))),
        ),
    )
    getJSONObject("display").put("chartSpans", JSONObject().put("fitness", "30 days"))
  }

  /**
   * Scenario: the engine writes a plot whose limits have no whole midpoint, as `"mid":null`.
   *
   * Expected behaviour: the snapshot still parses and the scale keeps its limits with no midpoint;
   * a plot that cannot be read costs that plot and leaves the rest of the snapshot.
   */
  @Test
  fun a_null_midpoint_keeps_the_snapshot_and_a_bad_plot_costs_only_itself() {
    val snap =
      snapshot(card("fitness")) {
        put(
          "plots",
          JSONObject()
            .put(
              "fatigue",
              JSONObject()
                .put("scale", JSONObject().put("low", 17).put("high", 60).put("mid", JSONObject.NULL))
                .put("line", JSONArray(listOf(17.4, 60.0))),
            )
            .put("hrv", JSONObject().put("scale", JSONObject().put("low", "x").put("high", 3))),
        )
      }
    assertEquals(PlotScale(17, 60, null), snap.plots.fatigue?.scale)
    assertNull(snap.plots.hrv)
  }

  /**
   * Scenario: the engine writes a year of fitness once, with each period's days, limits and change.
   *
   * Expected behaviour: the widget draws the month it drew before: the last 30 days of the line,
   * with the month's limits and words, not the year's.
   */
  @Test
  fun a_snapshot_of_every_period_draws_its_month() {
    val year = (0 until 365).map { 20.0 + it / 10.0 }
    fun window(days: Int, low: Int, high: Int, words: String) =
      JSONObject()
        .put("days", days)
        .put("scale", JSONObject().put("low", low).put("high", high))
        .put("change", JSONObject().put("short", "+3").put("words", words))
    val snap =
      snapshot(card("fitness")) {
        put(
          "plots",
          JSONObject()
            .put(
              "fitness",
              JSONObject()
                .put("line", JSONArray(year))
                .put(
                  "periods",
                  JSONObject()
                    .put("1m", window(30, 52, 62, "+3 in 1 month"))
                    .put("1y", window(365, 20, 57, "+36 in 1 year")),
                ),
            ),
        )
      }
    val fitness = snap.plots.fitness!!
    assertEquals(30, fitness.line.size)
    assertEquals(year.last().toFloat(), fitness.line.last())
    assertEquals(PlotScale(52, 62, null), fitness.scale)
    assertEquals("+3 in 1 month", fitness.change?.words)
  }

  private val periodDays = listOf("7d" to 7, "1m" to 30, "3m" to 90, "6m" to 180, "1y" to 365)
  private val periodWords = mapOf("7d" to "1 week", "1m" to "1 month", "3m" to "3 months", "6m" to "6 months", "1y" to "1 year")

  /** A snapshot whose card sits on [cardPeriod], with a year of fitness and each period's window. */
  private fun periodSnapshot(cardPeriod: String?): WidgetSnapshot {
    val year = (0 until 365).map { 20.0 + it / 10.0 }
    val windows = JSONObject()
    for ((id, days) in periodDays) {
      windows.put(
        id,
        JSONObject()
          .put("days", days)
          .put("span", periodWords[id])
          .put("scale", JSONObject().put("low", days).put("high", days + 10))
          .put("change", JSONObject().put("short", "+$days").put("words", "+$days in ${periodWords[id]}")),
      )
    }
    return snapshot(card("fitness")) {
      cardPeriod?.let { put("summaryPeriod", it) }
      put(
        "plots",
        JSONObject().put("fitness", JSONObject().put("line", JSONArray(year)).put("periods", windows)),
      )
      getJSONObject("display")
        .put(
          "periodLabels",
          JSONArray(
            periodDays.map { (id, _) ->
              JSONObject().put("id", id).put("short", id.uppercase()).put("long", periodWords[id])
            }),
        )
    }
  }

  /**
   * Scenario: the period button on the widget's plot steps through the five periods.
   *
   * Expected behaviour: a press moves to the next period in the Fitness page's order and the last
   * goes back to the first. An id the widget does not know starts again from the month's next.
   */
  @Test
  fun a_press_steps_to_the_next_period_and_wraps() {
    assertEquals("1m", SummaryPeriod.next("7d"))
    assertEquals("3m", SummaryPeriod.next("1m"))
    assertEquals("1y", SummaryPeriod.next("6m"))
    assertEquals("7d", SummaryPeriod.next("1y"))
    assertEquals("3m", SummaryPeriod.next("bogus"))
  }

  /**
   * Scenario: a widget on 3M over a card on a month.
   *
   * Expected behaviour: the plot is the last 90 days with that period's limits, the change is in
   * that period's words with its name under it, and the button says the period alone.
   */
  @Test
  fun a_widget_on_three_months_draws_ninety_days_with_that_periods_limits_and_words() {
    val snap = periodSnapshot("1m")
    val card = SummaryWidget.card(snap, SummaryPlacement(period = PeriodChoice("3m", cardAt = "1m")))
    assertEquals("3m", card.period)
    val chart = SummaryWidget.chart(snap, card) as SummaryChart.Line
    assertEquals(90, chart.values.size)
    assertEquals(PlotScale(90, 100, null), chart.scale)
    val hero = SummaryWidget.hero(snap, card)
    assertEquals("+90 in 3 months", hero.words)
    assertEquals("3 months", hero.period)
    val button = SummaryWidget.periodButton(snap, card)!!
    assertEquals("3M", button.label)
    assertEquals("3 months", button.spoken)
  }

  /** A snapshot on three months whose [measure] plot holds [held] days, worded [span], beside a 30 day chart span. */
  private fun shortSnapshot(hero: String, measure: String, held: Int, span: String): WidgetSnapshot {
    val window =
      JSONObject()
        .put("days", held)
        .put("span", span)
        .put("scale", JSONObject().put("low", 1).put("high", 99))
        .put("change", JSONObject().put("short", "+6").put("words", "+6 in $span"))
    val plot = JSONObject().put("periods", JSONObject().put("3m", window))
    // Form carries its days in values and no line; the others carry a line.
    if (measure == "form") plot.put("values", JSONArray((0 until held).map { it })) else plot.put("line", JSONArray((0 until held).map { 20.0 + it }))
    return snapshot(card(hero)) {
      put("summaryPeriod", "3m")
      put("plots", JSONObject().put(measure, plot).put("fatigue", JSONObject(plot.toString())))
      getJSONObject("display")
        .put("chartSpans", JSONObject().put("fitness", "30 days").put("hrv", "30 days"))
        .put(
          "periodLabels",
          JSONArray(listOf(JSONObject().put("id", "3m").put("short", "3M").put("long", "3 months"))),
        )
    }
  }

  /**
   * Scenario: an athlete with 60 days of fitness sets the widget to three months, beside a chart
   * span the engine words over the 30 day sparkline tail.
   *
   * Expected behaviour: the line under the change names the 60 days the window covers, and a form
   * headline, whose plot has no line, names its window the same way.
   */
  @Test
  fun the_period_under_the_change_is_the_windows_own_span_not_the_sparkline_tail() {
    val fitness = shortSnapshot("fitness", "fitness", 60, "60 days")
    assertEquals("60 days", SummaryWidget.hero(fitness, SummaryWidget.card(fitness, followCard)).period)
    val form = shortSnapshot("form", "form", 90, "3 months")
    assertEquals("3 months", SummaryWidget.hero(form, SummaryWidget.card(form, followCard)).period)
  }

  /**
   * Scenario: the large widget draws fatigue's plot over the card's period.
   *
   * Expected behaviour: its caption is that window's own span, and a snapshot naming no period
   * keeps the sparkline tail's words.
   */
  @Test
  fun fatigues_caption_is_its_windows_own_span() {
    val snap = shortSnapshot("fitness", "fitness", 90, "3 months")
    assertEquals("3 months", SummaryWidget.fatigueSpan(snap, SummaryWidget.card(snap, followCard)))
    val bare = snapshot(card("fitness"), withPlots())
    assertEquals("30 days", SummaryWidget.fatigueSpan(bare, SummaryWidget.card(bare, followCard)))
  }

  /**
   * Scenario: a large widget with a form headline and fitness among the chosen figures.
   *
   * Expected behaviour: the large size leads with fatigue and form's own rows, so fitness is drawn
   * as a figure, and form is not drawn twice.
   */
  @Test
  fun the_large_size_keeps_fitness_as_a_figure_under_a_form_headline() {
    val snap = snapshot(card("form", "fitness" to "Fitness", "hrv" to "HRV", "form" to "Form", "fatigue" to "Fatigue"))
    val drawn = SummaryWidget.card(snap, SummaryPlacement(hero = "form"))
    assertEquals(listOf("Fitness", "HRV"), SummaryWidget.figures(drawn, SummarySize.LARGE).map { it.label })
    assertEquals(listOf("HRV"), SummaryWidget.figures(drawn).map { it.label })
  }

  /**
   * Scenario: the athlete changes the card's period after a widget was set to its own.
   *
   * Expected behaviour: the widget's choice holds while the card sits where it was, and goes back
   * to the card's period once the card has moved.
   */
  @Test
  fun a_card_change_puts_a_widget_back_on_the_cards_period() {
    val choice = SummaryPlacement(period = PeriodChoice("3m", cardAt = "1m"))
    assertEquals("3m", SummaryWidget.card(periodSnapshot("1m"), choice).period)
    assertEquals("6m", SummaryWidget.card(periodSnapshot("6m"), choice).period)
    assertEquals("1m", SummaryWidget.card(periodSnapshot("1m"), followCard).period)
  }

  /**
   * Scenario: one press is stored once and read by every widget id.
   *
   * Expected behaviour: the stored period and the card's period then decode for any widget, and a
   * period stored without the card's reads as no choice.
   */
  @Test
  fun the_period_choice_is_stored_once_for_every_widget() {
    val stored = mapOf("period" to "6m", "period_card" to "1m")
    assertEquals(PeriodChoice("6m", "1m"), SummaryPlacementStore.decode(stored, 7).period)
    assertEquals(PeriodChoice("6m", "1m"), SummaryPlacementStore.decode(stored, 9).period)
    assertNull(SummaryPlacementStore.decode(mapOf("period" to "6m"), 7).period)
  }

  /**
   * Scenario: a snapshot written before the card kept a period.
   *
   * Expected behaviour: the widget draws the month it always drew, with no button.
   */
  @Test
  fun a_snapshot_with_no_card_period_draws_thirty_days_and_no_button() {
    val snap = periodSnapshot(null)
    val card = SummaryWidget.card(snap, SummaryPlacement(period = PeriodChoice("3m", cardAt = "1m")))
    assertNull(card.period)
    assertEquals(30, (SummaryWidget.chart(snap, card) as SummaryChart.Line).values.size)
    assertNull(SummaryWidget.periodButton(snap, card))
  }

  private fun fatigueCard(on: Boolean): JSONObject = card("fitness", "hrv" to "HRV").put("fatigueLine", on)

  /**
   * Scenario: fatigue's line is off on the card by default, and a placed widget may turn it on
   * or off for itself.
   *
   * Expected behaviour: a widget with nothing stored follows the card, so with the card's line off
   * neither the square nor the wide box draws fatigue's plot. Stored on, both draw it as a plot
   * of its own, and fitness keeps the same limits either way.
   */
  @Test
  fun fatigue_draws_its_own_plot_only_where_the_choice_resolves_to_on() {
    val snap = snapshot(fatigueCard(on = false), withPlots())
    val follows = SummaryWidget.card(snap, followCard)
    val on = SummaryWidget.card(snap, SummaryPlacement(fatigueLine = true))
    assertFalse(follows.fatigueLine)
    assertTrue(on.fatigueLine)
    for ((w, h) in listOf(158 to 248, 437 to 184)) {
      val words = SummaryWidget.words(snap, follows, age = "now")
      val off = SummaryWidget.geometry(w, h, SummaryWidget.ask(snap, follows, 1f), words)
      assertTrue("$w x $h draws ${off.fatigue}", off.fatigue != FatigueShown.PLOT)
      assertEquals(0, off.fatiguePlotDp)
      val drawn = SummaryWidget.geometry(w, h, SummaryWidget.ask(snap, on, 1f), words)
      assertEquals("$w x $h", FatigueShown.PLOT, drawn.fatigue)
      assertTrue("$w x $h fatigue ${drawn.fatiguePlotDp}", drawn.fatiguePlotDp >= 32)
      assertTrue("$w x $h fitness ${drawn.plotDp}", drawn.plotDp >= 40)
    }
    assertEquals(
      (SummaryWidget.chart(snap, follows) as SummaryChart.Line).scale,
      (SummaryWidget.chart(snap, on) as SummaryChart.Line).scale,
    )
    assertEquals(PlotScale(17, 61, null), (SummaryWidget.fatigueChart(snap) as SummaryChart.Line).scale)
  }

  @Test
  fun a_card_with_fatigues_line_on_is_followed_and_a_stored_off_overrides_it() {
    val snap = snapshot(fatigueCard(on = true), withPlots())
    assertTrue(SummaryWidget.card(snap, followCard).fatigueLine)
    assertFalse(SummaryWidget.card(snap, SummaryPlacement(fatigueLine = false)).fatigueLine)
  }

  @Test
  fun the_headline_carries_its_change_in_the_snapshots_words_and_no_arrow() {
    val snap = snapshot(card("fitness"), withPlots())
    val hero = SummaryWidget.hero(snap, SummaryWidget.card(snap, followCard))
    assertEquals("+6", hero.change)
    assertEquals("+6 in 30 days", hero.words)
    assertEquals("30 days", hero.period)
    assertNull(hero.spanNearPlot)
    assertEquals("1", hero.value)
  }

  /**
   * Scenario: a snapshot written before the engine sent the change words, whose hero still carries
   * the day-to-day arrow.
   *
   * Expected behaviour: the change is left out rather than read from the arrow, and the plot's
   * span is printed near the plot.
   */
  @Test
  fun a_snapshot_with_no_change_words_draws_no_change_and_no_arrow() {
    val snap = snapshot(card("fitness"), withPlots(change = false))
    val hero = SummaryWidget.hero(snap, SummaryWidget.card(snap, followCard))
    assertNull(hero.change)
    assertNull(hero.words)
    assertNull(hero.period)
    assertEquals("30 days", hero.spanNearPlot)
    assertEquals("1", hero.value)
    val g =
      SummaryWidget.geometry(141, 158, SummaryWidget.ask(snap, SummaryWidget.card(snap, followCard), 1f),
        SummaryWidget.words(snap, SummaryWidget.card(snap, followCard), age = "now"))
    assertTrue(g.plotDp >= 40)
  }

  @Test
  fun the_spoken_headline_says_its_value_its_change_and_its_plots_limits_and_not_fatigue() {
    val snap = snapshot(fatigueCard(on = false), withPlots())
    val drawn = SummaryWidget.card(snap, followCard)
    val limits = "{{metric}} plotted from {{low}} to {{high}}"
    assertEquals(
      "FITNESS 1. Fitness +6 over 30 days. FITNESS plotted from 27 to 37",
      SummaryWidget.heroSpoken(snap, drawn, limits),
    )
    assertEquals(
      "Fatigue plotted from 17 to 61",
      SummaryWidget.plotSpoken("Fatigue", PlotScale(17, 61, null), limits),
    )
  }

  /**
   * Scenario: the large size draws three plots, each once per theme, and a host refuses a drawing
   * whose images pass one and a half screens of pixels.
   *
   * Expected behaviour: the largest box the sheets draw stays under the limit of a 1080 x 2340
   * phone at its density.
   */
  @Test
  fun the_large_boxs_three_plots_in_two_themes_stay_under_the_bitmap_limit() {
    val g = SummaryWidget.geometry(437, 386, SummaryAsk(figures = 4), words)
    assertEquals(FatigueShown.PLOT, g.fatigue)
    assertTrue(g.formChartDp > 0)
    val bytes = SummaryWidget.plotBytes(g, density = 2.75f)
    assertTrue("$bytes bytes", bytes < SummaryWidget.bitmapLimitBytes(1080, 2340))
    assertTrue("three plots drawn", bytes > 0)
  }

  @Test
  fun nothing_stored_follows_the_card_and_each_choice_round_trips() {
    assertEquals(SummaryPlacement(), SummaryPlacementStore.decode(emptyMap<String, String>(), 7))
    val chosen = SummaryPlacement(hero = "form", sparkline = false, supporting = listOf("ftp"), fatigueLine = true)
    assertEquals(chosen, SummaryPlacementStore.decode(SummaryPlacementStore.encode(7, chosen), 7))
    assertEquals(emptyMap<String, String>(), SummaryPlacementStore.encode(7, SummaryPlacement()))
  }

  @Test
  fun a_restored_widget_keeps_its_fatigue_choice_under_its_new_id() {
    val values = SummaryPlacementStore.encode(3, SummaryPlacement(fatigueLine = true))
    val moved = WidgetIdRemap.remap(values, SummaryPlacementStore.PREFIXES, intArrayOf(3), intArrayOf(40))
    assertEquals(SummaryPlacement(fatigueLine = true), SummaryPlacementStore.decode(moved, 40))
    assertEquals(SummaryPlacement(), SummaryPlacementStore.decode(moved, 3))
  }

  /** The widget's layout files, found from wherever the test runs inside the repository. */
  private fun layout(name: String): String {
    var dir: java.io.File? = java.io.File(System.getProperty("user.dir")).absoluteFile
    while (dir != null) {
      val file = java.io.File(dir, "widget/android/res/layout/$name")
      if (file.exists()) return file.readText()
      dir = dir.parentFile
    }
    throw AssertionError("no layout $name")
  }

  /**
   * Scenario: the square broke "Fitness" as "Fit-" over "ness", since its name could take two
   * lines and hyphenate.
   *
   * Expected behaviour: no text in a Summary layout hyphenates, the name takes one line, and no
   * layout draws the hero's arrow.
   */
  @Test
  fun no_summary_text_hyphenates_and_no_layout_draws_the_hero_arrow() {
    for (name in SUMMARY_LAYOUTS) {
      val xml = layout(name)
      val frequencies = Regex("""hyphenationFrequency="([^"]*)"""").findAll(xml).map { it.groupValues[1] }
      assertTrue("$name: ${frequencies.toList()}", frequencies.all { it == "none" })
      assertFalse("$name draws the hero arrow", xml.contains("@+id/sum_trend"))
      val label = Regex("""<TextView[^>]*@\+id/sum_label"[^>]*>""").find(xml)?.value
      if (label != null) {
        assertTrue("$name: the name takes one line", label.contains("""android:maxLines="1""""))
        assertTrue("$name: the name never hyphenates", label.contains("""android:hyphenationFrequency="none""""))
      }
    }
  }

  private companion object {
    val SUMMARY_LAYOUTS =
      listOf("widget_small.xml", "widget_small_low.xml", "widget_medium.xml", "widget_medium_flat.xml",
        "widget_large.xml", "widget_large_column.xml", "widget_short.xml")
  }
}

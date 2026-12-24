package com.veloq.watch

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class WatchValuesTest {
  @Test
  fun wholeNumbersGoToTheWatchAsIntegersAndDecimalsStayDecimal() {
    val sent = WatchValues.toWatch(
      mapOf("q" to 7.0, "weight" to 31.5, "at" to 1.7e12, "far" to 1e300, "neg" to -3.0)
    ) as Map<*, *>

    assertEquals(7, sent["q"])
    assertTrue(sent["q"] is Int)
    assertEquals(31.5, sent["weight"])
    assertEquals(1_700_000_000_000L, sent["at"])
    assertTrue(sent["at"] is Long)
    assertEquals(1e300, sent["far"])
    assertEquals(-3, sent["neg"])
  }

  @Test
  fun nestedListsAndMapsAreCarriedAsTheyAre() {
    val sent = WatchValues.toWatch(
      mapOf(
        "k" to "plan",
        "sets" to listOf(listOf("Row", 8.0, 31.5), listOf("Row", 8.0, "")),
        "rest" to mapOf("s" to 90.0, "on" to true),
      )
    )

    assertEquals(
      mapOf(
        "k" to "plan",
        "sets" to listOf(listOf("Row", 8, 31.5), listOf("Row", 8, "")),
        "rest" to mapOf("s" to 90, "on" to true),
      ),
      sent,
    )
  }

  @Test
  fun aNullInsideARowIsRefusedAndOneInADictionaryLeavesItsKeyOut() {
    val row = mapOf("k" to "plan", "sets" to listOf(listOf("Row", 8.0, null)))
    assertThrows(IllegalArgumentException::class.java) { WatchValues.toWatch(row) }

    val sent = WatchValues.toWatch(mapOf("k" to "place", "rs" to null, "p" to mapOf("a" to null, "b" to 1.0)))
    assertEquals(mapOf("k" to "place", "p" to mapOf("b" to 1)), sent)
  }

  @Test
  fun aDictionaryFromTheWatchIsKeyedByStrings() {
    val heard = WatchValues.fromWatch(
      mapOf("k" to "lap", 3 to listOf('x', 12L), "hr" to 132, "r" to 2.5f)
    )

    assertEquals(
      mapOf("k" to "lap", "3" to listOf("x", 12L), "hr" to 132, "r" to 2.5f),
      heard,
    )
  }

  @Test
  fun aMessageFromTheSetsScreenIsMarkedAndKeepsWhatItCarried() {
    val heard = WatchValues.fromSetsScreen(mapOf("k" to "hello", "v" to 1, "app" to "1.0.0"))

    assertEquals(mapOf("k" to "hello", "v" to 1, "app" to "1.0.0", "field" to "sets"), heard)
  }
}

package com.veloq.watch

import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Test

class WatchSectionsJsonTest {
  @Test
  fun aHeldMessageWithTwoSectionsIsTheJsonTheEngineReads() {
    val message = mapOf<String, Any?>(
      "k" to "held",
      "w" to "7",
      "s" to listOf(
        mapOf("i" to "a1", "r" to 3),
        mapOf("i" to "b\"2", "r" to 4L),
      ),
    )
    val json = JsonParser.parseString(WatchSectionsJson.encode(message)).asJsonObject
    assertEquals("held", json["k"].asString)
    assertEquals("7", json["w"].asString)
    val sections = json["s"].asJsonArray
    assertEquals(2, sections.size())
    assertEquals("a1", sections[0].asJsonObject["i"].asString)
    assertEquals(3, sections[0].asJsonObject["r"].asLong.toInt())
    assertEquals("b\"2", sections[1].asJsonObject["i"].asString)
    assertEquals(4L, sections[1].asJsonObject["r"].asLong)
  }

  @Test
  fun nullsAreLeftOutAndControlCharactersEscaped() {
    val json = JsonParser.parseString(
      WatchSectionsJson.encode(mapOf("k" to "held", "x" to null, "w" to "a\nb\u0001")),
    ).asJsonObject
    assertEquals(setOf("k", "w"), json.keySet())
    assertEquals("a\nb\u0001", json["w"].asString)
  }
}

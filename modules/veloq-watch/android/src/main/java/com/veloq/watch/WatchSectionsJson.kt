package com.veloq.watch

import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * A message from the watch as the JSON the engine reads, written by hand so it runs the same in a
 * unit test as on the phone, and a batch the engine composed as the values the link sends. A null
 * leaves its key out, as it does on the way to the watch.
 */
internal object WatchSectionsJson {
  fun encode(value: Any?): String = StringBuilder().also { write(it, value) }.toString()

  /** The engine's JSON as maps, lists, strings, booleans and numbers. A JSON null is left out of a dictionary. */
  fun decode(text: String): Any? = plain(JSONTokener(text).nextValue())

  private fun plain(value: Any?): Any? = when (value) {
    is JSONObject -> value.keys().asSequence()
      .mapNotNull { key -> plain(value.get(key))?.let { key to it } }
      .toMap()
    is JSONArray -> (0 until value.length()).map { plain(value.get(it)) }
    JSONObject.NULL -> null
    is java.math.BigDecimal -> value.toDouble()
    is java.math.BigInteger -> value.toLong()
    else -> value
  }

  private fun write(out: StringBuilder, value: Any?) {
    when (value) {
      null -> out.append("null")
      is Map<*, *> -> {
        out.append('{')
        var first = true
        for ((key, item) in value) {
          if (item == null) continue
          if (!first) out.append(',')
          first = false
          quote(out, key.toString())
          out.append(':')
          write(out, item)
        }
        out.append('}')
      }
      is Iterable<*> -> {
        out.append('[')
        value.forEachIndexed { index, item ->
          if (index > 0) out.append(',')
          write(out, item)
        }
        out.append(']')
      }
      is Boolean -> out.append(value)
      is Double, is Float -> {
        val number = (value as Number).toDouble()
        if (number.isNaN() || number.isInfinite()) out.append("null") else out.append(number)
      }
      is Number -> out.append(value)
      else -> quote(out, value.toString())
    }
  }

  private fun quote(out: StringBuilder, text: String) {
    out.append('"')
    for (c in text) {
      when {
        c == '"' -> out.append("\\\"")
        c == '\\' -> out.append("\\\\")
        c < ' ' -> out.append(String.format("\\u%04x", c.code))
        else -> out.append(c)
      }
    }
    out.append('"')
  }
}

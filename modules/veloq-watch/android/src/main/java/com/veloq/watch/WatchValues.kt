package com.veloq.watch

/**
 * The values a message carries, in the types each side of the link reads.
 *
 * JavaScript has one number type and the bridge hands every number over as a double, while the
 * watch keeps whole numbers and decimals apart and does integer arithmetic on the first. So a whole
 * number goes over as an integer, a long past the integer range, and anything else as a double.
 * A null never goes: a dictionary leaves the key out and a list refuses it. Nothing else is changed: what a message means is decided outside this module.
 */
internal object WatchValues {
  fun toWatch(value: Any?): Any? = when (value) {
    is Map<*, *> -> value.entries
      .filter { (_, item) -> item != null }
      .associate { (key, item) -> key.toString() to toWatch(item) }
    is List<*> -> value.map(::inList)
    is Array<*> -> value.map(::inList)
    is Double -> number(value)
    is Float -> number(value.toDouble())
    else -> value
  }

  /**
   * The library's hash of a null throws, and a null left in a row would move every column after
   * it, so a null in a list is refused rather than dropped. A dictionary leaves a null's key out.
   */
  private fun inList(item: Any?): Any? =
    toWatch(item ?: throw IllegalArgumentException("a message to the watch holds a null in a list"))

  /** A dictionary from the watch may be keyed by numbers, and JavaScript keys are strings. */
  fun fromWatch(value: Any?): Any? = when (value) {
    is Map<*, *> -> value.entries.associate { (key, item) -> key.toString() to fromWatch(item) }
    is List<*> -> value.map(::fromWatch)
    is Array<*> -> value.map(::fromWatch)
    is Char -> value.toString()
    else -> value
  }

  /** A message the sets screen sent, marked so the engine keeps it apart from the lift screen's. */
  fun fromSetsScreen(message: Map<String, Any?>): Map<String, Any?> = message + ("field" to "sets")

  private fun number(value: Double): Any = when {
    value.isNaN() || value.isInfinite() || value != Math.rint(value) -> value
    value >= Int.MIN_VALUE && value <= Int.MAX_VALUE -> value.toInt()
    value >= Long.MIN_VALUE && value <= Long.MAX_VALUE -> value.toLong()
    else -> value
  }
}

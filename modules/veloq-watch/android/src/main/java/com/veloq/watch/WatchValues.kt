package com.veloq.watch

/**
 * The values a message carries, in the types each side of the link reads.
 *
 * JavaScript has one number type and the bridge hands every number over as a double, while the
 * watch keeps whole numbers and decimals apart and does integer arithmetic on the first. So a whole
 * number goes over as an integer, a long past the integer range, and anything else as a double.
 * Nothing else is changed: what a message means is decided outside this module.
 */
internal object WatchValues {
  fun toWatch(value: Any?): Any? = when (value) {
    is Map<*, *> -> value.entries.associate { (key, item) -> key.toString() to toWatch(item) }
    is List<*> -> value.map(::toWatch)
    is Array<*> -> value.map(::toWatch)
    is Double -> number(value)
    is Float -> number(value.toDouble())
    else -> value
  }

  /** A dictionary from the watch may be keyed by numbers, and JavaScript keys are strings. */
  fun fromWatch(value: Any?): Any? = when (value) {
    is Map<*, *> -> value.entries.associate { (key, item) -> key.toString() to fromWatch(item) }
    is List<*> -> value.map(::fromWatch)
    is Array<*> -> value.map(::fromWatch)
    is Char -> value.toString()
    else -> value
  }

  private fun number(value: Double): Any = when {
    value.isNaN() || value.isInfinite() || value != Math.rint(value) -> value
    value >= Int.MIN_VALUE && value <= Int.MAX_VALUE -> value.toInt()
    value >= Long.MIN_VALUE && value <= Long.MAX_VALUE -> value.toLong()
    else -> value
  }
}

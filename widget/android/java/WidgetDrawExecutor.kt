package __PKG__.widget

import android.content.BroadcastReceiver
import java.util.concurrent.Executors

/**
 * One thread draws every provider's update. A broadcast's main-thread budget is short and the four
 * providers decode and scale bitmaps, so the draw leaves the main thread and the receiver is held
 * open with `goAsync` until it finishes.
 */
object WidgetDrawExecutor {
  private val executor = Executors.newSingleThreadExecutor { r -> Thread(r, "widget-draw") }

  fun run(receiver: BroadcastReceiver, draw: () -> Unit) {
    val pending = receiver.goAsync()
    executor.execute {
      try {
        draw()
      } finally {
        pending?.finish()
      }
    }
  }
}

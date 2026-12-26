package __PKG__.widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Bundle
import com.veloq.WidgetDataRefreshWorker

/**
 * Last activity widget: how the most recent activity compared (its rank among the attempts at
 * its route, or its load against the typical one), with the route outline drawn natively from the
 * snapshot's normalised points. The whole widget deep-links into the activity detail screen.
 */
class VeloqActivityWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
    WidgetDrawExecutor.run(this) {
      val snap = WidgetSnapshot.read(context)
      for (id in ids) update(context, manager, snap, id)
      WidgetDataRefreshWorker.widgetPlaced(context)
    }
  }

  /**
   * The day word is drawn from the phone's day, so a change of day, of the clock or of the zone
   * redraws every placed widget from the stored snapshot, with no network and whatever the source.
   */
  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      Intent.ACTION_DATE_CHANGED,
      Intent.ACTION_TIME_CHANGED,
      Intent.ACTION_TIMEZONE_CHANGED -> {
        val manager = AppWidgetManager.getInstance(context)
        val ids = manager.getAppWidgetIds(ComponentName(context, VeloqActivityWidgetProvider::class.java))
        val snap = WidgetSnapshot.read(context)
        for (id in ids) update(context, manager, snap, id)
      }
      else -> super.onReceive(context, intent)
    }
  }

  override fun onEnabled(context: Context) {
    WidgetDataRefreshWorker.widgetPlaced(context)
  }

  override fun onDisabled(context: Context) {
    WidgetDataRefreshWorker.reconcile(context)
  }

  override fun onAppWidgetOptionsChanged(
    context: Context,
    manager: AppWidgetManager,
    id: Int,
    newOptions: Bundle,
  ) {
    update(context, manager, WidgetSnapshot.read(context), id)
  }

  private fun update(
    context: Context,
    manager: AppWidgetManager,
    snap: WidgetSnapshot?,
    id: Int,
  ) {
    val options = manager.getAppWidgetOptions(id)
    manager.updateAppWidget(
      id,
      WidgetLayouts.build(options, { LastActivityWidget.sizeFor(it.widthDp, it.heightDp) }) {
        WidgetRenderer.renderActivity(context, snap, it.widthDp, it.heightDp)
      })
  }
}

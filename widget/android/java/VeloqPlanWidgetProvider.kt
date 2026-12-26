package __PKG__.widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Bundle
import com.veloq.WidgetDataRefreshWorker

/**
 * Plan widget: today's first entry on a small placement, and today with the next two days on a
 * medium one. Each row opens Plan on its day.
 *
 * The snapshot holds eight days and the widget picks today by the phone's date, so a change of
 * day, of the clock or of the zone redraws every placed widget from the stored file, with no app
 * and no network.
 */
class VeloqPlanWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
    WidgetDrawExecutor.run(this) {
      val snap = WidgetSnapshot.read(context)
      for (id in ids) update(context, manager, snap, id)
      WidgetDataRefreshWorker.widgetPlaced(context)
    }
  }

  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      Intent.ACTION_DATE_CHANGED,
      Intent.ACTION_TIME_CHANGED,
      Intent.ACTION_TIMEZONE_CHANGED -> {
        val manager = AppWidgetManager.getInstance(context)
        val ids = manager.getAppWidgetIds(ComponentName(context, VeloqPlanWidgetProvider::class.java))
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
      WidgetLayouts.build(options, { PlanWidget.sizeFor(it.widthDp, it.heightDp) }) {
        PlanWidgetRenderer.render(context, snap, it.widthDp, it.heightDp)
      })
  }
}

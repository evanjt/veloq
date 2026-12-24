package com.veloq.watch

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private const val LIFT_APP = "0a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d"
private const val SETS_APP = "9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f"
private const val OTHER_APP = "11112222-3333-4444-8555-666677778888"

/** Runs posted work in order, and delayed work once the clock reaches it. */
private class FakeClock : LinkScheduler {
  private class Task(val at: Long, val order: Long, val run: () -> Unit)

  var now = 0L
    private set
  private var order = 0L
  private val tasks = mutableListOf<Task>()

  override fun post(task: () -> Unit) {
    postDelayed(0, task)
  }

  override fun postDelayed(delayMs: Long, task: () -> Unit): () -> Unit {
    val entry = Task(now + delayMs, order++, task)
    tasks += entry
    return { tasks.remove(entry) }
  }

  /** Run everything due by [ms] from now, in time order, posted work included. */
  fun advance(ms: Long = 0) {
    val end = now + ms
    while (true) {
      val next = tasks.filter { it.at <= end }.minWithOrNull(compareBy<Task>({ it.at }, { it.order })) ?: break
      tasks.remove(next)
      now = maxOf(now, next.at)
      next.run()
    }
    now = end
  }
}

/** One opening of a pretend library: it answers only when the test says so. */
private class FakeLibrary(
  private var watches: List<WatchDevice>,
  private val withLift: Set<Long> = watches.map { it.id }.toSet(),
) : GarminLibrary {
  var events: LibraryEvents? = null
  var closed = false
  val appListeners = LinkedHashMap<String, (List<Any?>?, String) -> Unit>()
  val sent = mutableListOf<Pair<String, Map<String, Any?>>>()
  val sentTo = mutableListOf<Long>()
  val sendAnswers = mutableListOf<(String) -> Unit>()

  override fun initialize(events: LibraryEvents) {
    this.events = events
  }

  override fun close() {
    closed = true
    appListeners.clear()
  }

  override fun knownDevices(): List<WatchDevice> = watches
  override fun connectedDevices(): List<WatchDevice> = watches
  val deviceEvents = mutableListOf<() -> Unit>()

  fun connected(list: List<WatchDevice>) {
    watches = list
  }

  override fun onDeviceEvents(device: WatchDevice, changed: () -> Unit) {
    deviceEvents += changed
  }

  override fun onAppEvents(device: WatchDevice, appId: String, heard: (List<Any?>?, String) -> Unit) {
    appListeners[appId] = heard
  }

  override fun offAppEvents(device: WatchDevice, appId: String) {
    appListeners.remove(appId)
  }

  override fun send(device: WatchDevice, appId: String, message: Map<String, Any?>, answered: (String) -> Unit) {
    if (appId != LIFT_APP) return
    sent += appId to message
    sentTo += device.id
    sendAnswers += answered
  }

  override fun appInfo(device: WatchDevice, appId: String, answered: (Boolean, Int?) -> Unit) {
    answered(device.id in withLift, null)
  }

  override fun openStore(appId: String) {}
}

class GarminLinkTest {
  private val clock = FakeClock()
  private val watch = WatchDevice(7, "Trail watch")
  private val opened = mutableListOf<FakeLibrary>()
  private val heard = mutableListOf<Map<String, Any?>>()
  private val logged = mutableListOf<String>()
  private val results = mutableListOf<String>()
  private var retries = 0

  private var devicesToOpen = listOf(watch)
  private var liftOn: Set<Long>? = null

  private val link = GarminLink(
    openLibrary = { FakeLibrary(devicesToOpen, liftOn ?: devicesToOpen.map { it.id }.toSet()).also { opened += it } },
    scheduler = clock,
    log = { message, _ -> logged += message },
  ).apply {
    listener = object : WatchLinkListener {
      override fun onMessage(message: Map<String, Any?>) {
        heard += message
      }

      override fun onState(status: LinkStatus) {}

      override fun onRetryDue() {
        retries += 1
      }
    }
  }

  private fun start(companion: String? = SETS_APP) {
    clock.post { link.start(LIFT_APP, companion) }
    clock.advance()
  }

  private fun stop() {
    clock.post { link.stop() }
    clock.advance()
  }

  private fun ready(library: FakeLibrary = opened.last()) {
    library.events!!.onReady()
    clock.advance()
  }

  private fun send(kind: String) {
    clock.post { link.send(mapOf("k" to kind)) { results += it } }
    clock.advance()
  }

  /** A message from the watch, as every receiver still registered in the process would hear it. */
  private fun watchSays(kind: String) {
    for (library in opened) library.appListeners[LIFT_APP]?.invoke(listOf(mapOf("k" to kind)), MESSAGE_SUCCESS)
    clock.advance()
  }

  @Test
  fun aSecondStartForTheSameAppsKeepsTheLinkAndTheSendInFlight() {
    start()
    ready()
    send("plan")
    assertEquals(1, opened.single().sent.size)

    start()

    assertEquals(1, opened.size)
    assertFalse(opened.single().closed)
    assertEquals(WatchState.CONNECTED, link.state)
    assertEquals(emptyList<String>(), results)
    opened.single().sendAnswers.single()(MESSAGE_SUCCESS)
    clock.advance()
    assertEquals(listOf(SendResult.SENT), results)
  }

  @Test
  fun aSecondStartWhileStartingKeepsTheOpening() {
    start()
    start()

    assertEquals(1, opened.size)
    ready()
    assertEquals(WatchState.CONNECTED, link.state)
  }

  @Test
  fun anotherCompanionOrNoneReopensTheLink() {
    start()
    ready()

    start(companion = OTHER_APP)
    assertEquals(2, opened.size)
    assertTrue(opened[0].closed)

    start(companion = null)
    assertEquals(3, opened.size)
    assertTrue(opened[1].closed)
  }

  @Test
  fun aStartAfterGarminConnectRefusedOpensAgain() {
    start()
    opened.single().events!!.onInitializeError("GCM_NOT_INSTALLED")
    clock.advance()
    assertEquals(WatchState.UNAVAILABLE, link.state)

    start()

    assertEquals(2, opened.size)
    assertEquals(WatchState.STARTING, link.state)
  }

  @Test
  fun aStopBeforeReadyReleasesTheOpeningAndALateReadyHoldsNothing() {
    start()
    clock.advance(300)
    stop()
    assertTrue(opened[0].closed)

    ready(opened[0])
    assertEquals(WatchState.STOPPED, link.state)

    start()
    ready()
    assertEquals(WatchState.CONNECTED, link.state)
  }

  @Test
  fun aLibraryThatNeverAnswersIsOpenedOnceMoreAtTheLimit() {
    start()
    clock.advance(START_LIMIT_MS - 1)
    assertEquals(1, opened.size)

    clock.advance(1)

    assertTrue(opened[0].closed)
    assertEquals(2, opened.size)
    assertEquals(WatchState.STARTING, link.state)
    ready()
    assertEquals(WatchState.CONNECTED, link.state)
  }

  @Test
  fun aSecondMissReportsTheServiceFailed() {
    start()
    clock.advance(START_LIMIT_MS)
    clock.advance(START_LIMIT_MS)

    assertEquals(2, opened.size)
    assertTrue(opened[1].closed)
    assertEquals(WatchState.UNAVAILABLE, link.state)
    assertEquals(UnavailableReason.FAILED, link.status.reason)
    clock.advance(10 * START_LIMIT_MS)
    assertEquals(2, opened.size)
  }

  @Test
  fun aLinkThatAnsweredIsNotOpenedAgainAtTheLimit() {
    start()
    ready()
    clock.advance(10 * START_LIMIT_MS)

    assertEquals(1, opened.size)
    assertEquals(WatchState.CONNECTED, link.state)
  }

  @Test
  fun afterGarminConnectRestartsASendGoesOutAndTheWatchIsHeardOnce() {
    start()
    ready()

    // Garmin Connect goes away, and the library answers ready again on the same listener when it
    // comes back.
    opened[0].events!!.onShutDown()
    clock.advance()
    opened[0].events!!.onReady()
    clock.advance()
    assertNotEquals(WatchState.CONNECTED, link.state)

    clock.advance(RETRY_FIRST_MS)
    assertTrue(opened[0].closed)
    assertEquals(2, opened.size)
    ready()
    assertEquals(WatchState.CONNECTED, link.state)

    send("plan")
    assertEquals(listOf(LIFT_APP to mapOf<String, Any?>("k" to "plan")), opened[1].sent)
    watchSays("lap")
    assertEquals(listOf(mapOf<String, Any?>("k" to "lap")), heard)
  }

  @Test
  fun aSendWhileGarminConnectIsGoneAnswersUnavailable() {
    start()
    ready()
    opened[0].events!!.onShutDown()
    clock.advance()

    send("plan")

    assertEquals(listOf(SendResult.UNAVAILABLE), results)
    assertTrue(opened[0].sent.isEmpty())
  }

  @Test
  fun eachRecoveryThatFailsWaitsLongerBeforeTheNext() {
    start()
    ready()
    opened[0].events!!.onShutDown()
    clock.advance()

    clock.advance(RETRY_FIRST_MS)
    assertEquals(2, opened.size)
    opened[1].events!!.onInitializeError("SERVICE_ERROR")
    clock.advance()
    assertEquals(WatchState.UNAVAILABLE, link.state)

    clock.advance(RETRY_FIRST_MS)
    assertEquals(2, opened.size)
    clock.advance(RETRY_FIRST_MS)
    assertEquals(3, opened.size)
    ready()
    assertEquals(WatchState.CONNECTED, link.state)
  }

  @Test
  fun aStopBetweenTheLossAndTheRetryOpensNothing() {
    start()
    ready()
    opened[0].events!!.onShutDown()
    clock.advance()

    stop()
    clock.advance(100 * RETRY_FIRST_MS)

    assertEquals(1, opened.size)
    assertEquals(WatchState.STOPPED, link.state)
  }

  @Test
  fun aStartDuringTheRecoveryWaitOpensAtOnceAndKeepsRecovering() {
    start()
    ready()
    opened[0].events!!.onShutDown()
    clock.advance()

    start()
    assertEquals(2, opened.size)
    clock.advance(START_LIMIT_MS)
    clock.advance(START_LIMIT_MS)
    assertEquals(WatchState.UNAVAILABLE, link.state)
    assertEquals(3, opened.size)

    // The wait after the first loss's retry was taken, so this one is longer.
    clock.advance(2 * RETRY_FIRST_MS - 1)
    assertEquals(3, opened.size)
    clock.advance(1)
    assertEquals(4, opened.size)
  }

  @Test
  fun eachLossAndEachRecoveryIsLogged() {
    start()
    ready()
    logged.clear()

    opened[0].events!!.onShutDown()
    clock.advance()
    assertEquals(1, logged.count { it.startsWith("lost") })

    clock.advance(RETRY_FIRST_MS)
    ready()
    assertEquals(1, logged.count { it.startsWith("recovered") })
  }

  @Test
  fun theLinkFollowsTheDeviceWithTheLiftScreenWhenAnotherIsListedFirst() {
    val bikeComputer = WatchDevice(3, "Bike computer")
    devicesToOpen = listOf(bikeComputer, watch)
    liftOn = setOf(watch.id)
    start()
    ready()
    send("plan")
    assertEquals(setOf(LIFT_APP, SETS_APP), opened.single().appListeners.keys)
    assertEquals(1, opened.single().sent.size)
    assertEquals(listOf(watch.id), opened.single().sentTo)
  }

  @Test
  fun aDeviceListedFirstDoesNotTakeTheLinkMidLift() {
    val bikeComputer = WatchDevice(3, "Bike computer")
    devicesToOpen = listOf(watch)
    start()
    ready()
    val library = opened.single()
    library.connected(listOf(bikeComputer, watch))
    library.deviceEvents.forEach { it() }
    clock.advance()
    send("plan")
    assertEquals(listOf(watch.id), library.sentTo)
    watchSays("press")
    assertEquals(listOf(mapOf<String, Any?>("k" to "press")), heard)
  }

  @Test
  fun aWatchThatDropsAndReturnsTakesTheLinkBackFromADeviceWithNoLiftScreen() {
    val bikeComputer = WatchDevice(3, "Bike computer")
    devicesToOpen = listOf(bikeComputer, watch)
    liftOn = setOf(watch.id)
    start()
    ready()
    val library = opened.single()

    library.connected(listOf(bikeComputer))
    library.deviceEvents.forEach { it() }
    clock.advance()
    library.connected(listOf(bikeComputer, watch))
    library.deviceEvents.forEach { it() }
    clock.advance()
    send("plan")

    assertEquals(listOf(watch.id), library.sentTo)
    watchSays("press")
    assertEquals(listOf(mapOf<String, Any?>("k" to "press")), heard)
  }

  @Test
  fun aWatchTurnedOnAfterALoneBikeComputerWithNoLiftScreenTakesTheLink() {
    val bikeComputer = WatchDevice(3, "Bike computer")
    devicesToOpen = listOf(bikeComputer)
    liftOn = setOf(watch.id)
    start()
    ready()
    val library = opened.single()

    library.connected(listOf(bikeComputer, watch))
    library.deviceEvents.forEach { it() }
    clock.advance()
    send("plan")

    assertEquals(listOf(watch.id), library.sentTo)
  }

  @Test
  fun aRetryAskedForFiresOnceWhenItsWaitIsUp() {
    start()
    ready()

    clock.post { link.askRetry(5_000) }
    clock.advance(4_999)
    assertEquals(0, retries)
    clock.advance(1)
    assertEquals(1, retries)
    clock.advance(100_000)
    assertEquals(1, retries)
  }

  @Test
  fun aStopBeforeTheRetryIsDueFiresNone() {
    start()
    ready()
    clock.post { link.askRetry(5_000) }
    clock.advance(1_000)

    stop()
    clock.advance(100_000)

    assertEquals(0, retries)
  }

  @Test
  fun aSecondRetryAskedForReplacesTheFirst() {
    start()
    clock.post { link.askRetry(5_000) }
    clock.post { link.askRetry(10_000) }
    clock.advance(5_000)
    assertEquals(0, retries)
    clock.advance(5_000)
    assertEquals(1, retries)
  }

  @Test
  fun aRetryCancelledFiresNone() {
    start()
    clock.post { link.askRetry(5_000) }
    clock.post { link.cancelRetryEvent() }
    clock.advance(100_000)
    assertEquals(0, retries)
  }
}

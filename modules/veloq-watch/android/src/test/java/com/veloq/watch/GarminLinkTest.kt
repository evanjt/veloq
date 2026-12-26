package com.veloq.watch

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private const val LIFT_APP = "0a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d"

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
  lostFirstAnswer: Set<Long> = emptySet(),
) : GarminLibrary {
  var events: LibraryEvents? = null
  var closed = false
  val appListeners = LinkedHashMap<String, (List<Any?>?, String) -> Unit>()
  val sent = mutableListOf<Pair<String, Map<String, Any?>>>()
  val sentTo = mutableListOf<Long>()
  val sendAnswers = mutableListOf<(String) -> Unit>()
  val infoAsks = mutableListOf<Long>()
  private val lostFirstAnswer = lostFirstAnswer.toMutableSet()

  override fun initialize(events: LibraryEvents) {
    this.events = events
  }

  override fun close() {
    closed = true
    appListeners.clear()
  }

  override fun knownDevices(): List<WatchDevice> = watches
  override fun connectedDevices(): List<WatchDevice> = watches
  val deviceEvents = mutableListOf<(Boolean) -> Unit>()
  val deviceEventsById = HashMap<Long, (Boolean) -> Unit>()
  val infoAnswers = mutableListOf<(Boolean, Int?) -> Unit>()
  var answersInfo = true

  fun connected(list: List<WatchDevice>) {
    watches = list
  }

  override fun onDeviceEvents(device: WatchDevice, changed: (Boolean) -> Unit) {
    deviceEvents += changed
    deviceEventsById[device.id] = changed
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
    infoAsks += device.id
    // A device in [lostFirstAnswer] loses its first answer, as a watch too busy to say would.
    if (lostFirstAnswer.remove(device.id)) return
    if (answersInfo) answered(device.id in withLift, null) else infoAnswers += answered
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
  private var lostAnswers: Set<Long> = emptySet()

  private val link = GarminLink(
    openLibrary = {
      val withLift = liftOn ?: devicesToOpen.map { it.id }.toSet()
      FakeLibrary(devicesToOpen, withLift, lostAnswers).also { opened += it }
    },
    scheduler = clock,
    log = { message, _ -> logged += message },
    measure = { message ->
      val bytes = message["bytes"] as? Int ?: 100
      check(bytes >= 0) { "not serialisable" }
      bytes
    },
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

  private fun start() = hold(LinkHold.LIFT)

  private fun stop() = release(LinkHold.LIFT)

  private fun hold(hold: LinkHold) {
    clock.post { link.hold(hold, LIFT_APP) }
    clock.advance()
  }

  private fun release(hold: LinkHold) {
    clock.post { link.release(hold) }
    clock.advance()
  }

  private fun sync(name: String, bytes: Int = 400) {
    clock.post { link.send(mapOf("k" to "secs", "n" to name, "bytes" to bytes), lane = Lane.SYNC) { results += it } }
    clock.advance()
  }

  /** What the library was given to send, by the name a sync message carries or else its kind. */
  private fun FakeLibrary.names() = sent.map { (_, message) -> message["n"] ?: message["k"] }

  private fun FakeLibrary.answer(index: Int, status: String = MESSAGE_SUCCESS) {
    sendAnswers[index](status)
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
  fun aMessageTheWatchTakesLogsNothing() {
    start()
    ready()
    logged.clear()

    send("plan")
    opened.single().sendAnswers.single()(MESSAGE_SUCCESS)
    clock.advance()

    assertEquals(listOf(SendResult.SENT), results)
    assertEquals(emptyList<String>(), logged)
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
  fun aSecondMissReportsTheServiceFailedAndOpensAgainAfterTheRetryWait() {
    start()
    clock.advance(START_LIMIT_MS)
    clock.advance(START_LIMIT_MS)

    assertEquals(2, opened.size)
    assertTrue(opened[1].closed)
    assertEquals(WatchState.UNAVAILABLE, link.state)
    assertEquals(UnavailableReason.FAILED, link.status.reason)

    clock.advance(RETRY_FIRST_MS)
    assertEquals(3, opened.size)
    assertEquals(WatchState.STARTING, link.state)
    ready()
    assertEquals(WatchState.CONNECTED, link.state)
  }

  @Test
  fun aStopWhileAMissedStartWaitsToOpenAgainOpensNothing() {
    start()
    clock.advance(START_LIMIT_MS)
    clock.advance(START_LIMIT_MS)
    assertEquals(WatchState.UNAVAILABLE, link.state)

    stop()
    clock.advance(10 * RETRY_MAX_MS)

    assertEquals(2, opened.size)
    assertEquals(WatchState.STOPPED, link.state)
  }

  @Test
  fun aRefusalOtherThanMissingOrOldIsTriedAgainAfterTheRetryWait() {
    start()
    opened.single().events!!.onInitializeError("SERVICE_ERROR")
    clock.advance()
    assertEquals(WatchState.UNAVAILABLE, link.state)

    clock.advance(RETRY_FIRST_MS)

    assertEquals(2, opened.size)
  }

  @Test
  fun aGarminConnectThatIsMissingOrOldIsNotTriedAgain() {
    for (name in listOf("GCM_NOT_INSTALLED", "GCM_UPGRADE_NEEDED")) {
      val before = opened.size
      start()
      opened.last().events!!.onInitializeError(name)
      clock.advance()
      clock.advance(10 * RETRY_MAX_MS)
      assertEquals(before + 1, opened.size)
      stop()
    }
  }

  @Test
  fun anOpenLinkWithNoWatchConnectsOnTheSlowTickWhenTheListGainsOneWithNoEvent() {
    devicesToOpen = emptyList()
    start()
    ready()
    assertEquals(WatchState.NO_WATCH, link.state)

    opened.last().connected(listOf(watch))
    clock.advance(RETRY_MAX_MS - 1)
    assertEquals(WatchState.NO_WATCH, link.state)
    clock.advance(1)

    assertEquals(WatchState.CONNECTED, link.state)
  }

  @Test
  fun aStopCancelsTheSlowTick() {
    devicesToOpen = emptyList()
    start()
    ready()
    val library = opened.last()
    stop()
    library.connected(listOf(watch))

    clock.advance(10 * RETRY_MAX_MS)

    assertEquals(WatchState.STOPPED, link.state)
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
    assertEquals(setOf(LIFT_APP), opened.single().appListeners.keys)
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
    library.deviceEvents.forEach { it(true) }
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
    library.deviceEvents.forEach { it(true) }
    clock.advance()
    library.connected(listOf(bikeComputer, watch))
    library.deviceEvents.forEach { it(true) }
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
    library.deviceEvents.forEach { it(true) }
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

  @Test
  fun aLiftReleaseWhileASyncHoldsKeepsTheLibraryOpen() {
    hold(LinkHold.SYNC)
    ready()
    hold(LinkHold.LIFT)

    release(LinkHold.LIFT)

    assertEquals(1, opened.size)
    assertFalse(opened.single().closed)
    assertEquals(WatchState.CONNECTED, link.state)
    release(LinkHold.SYNC)
    assertTrue(opened.single().closed)
    assertEquals(WatchState.STOPPED, link.state)
  }

  @Test
  fun onlyTheLiftHoldStartsTheService() {
    assertTrue(startsService(LinkHold.LIFT))
    assertFalse(startsService(LinkHold.PAGE))
    assertFalse(startsService(LinkHold.SYNC))
  }

  @Test
  fun aPageHoldAndASyncHoldShareTheLinkAndTheLastReleaseClosesIt() {
    hold(LinkHold.PAGE)
    ready()

    // The sync joins the link the page holds rather than opening another.
    hold(LinkHold.SYNC)
    assertEquals(1, opened.size)
    assertEquals(setOf(LinkHold.PAGE, LinkHold.SYNC), link.held)

    release(LinkHold.PAGE)
    assertFalse(opened.single().closed)
    release(LinkHold.SYNC)
    assertTrue(opened.single().closed)
  }

  @Test
  fun releasingAHoldNotTakenChangesNothing() {
    start()
    ready()

    release(LinkHold.PAGE)
    release(LinkHold.SYNC)

    assertFalse(opened.single().closed)
    assertEquals(WatchState.CONNECTED, link.state)
  }

  @Test
  fun aRuntimeThatGoesReleasesThePageAndTheLiftAndLeavesTheSync() {
    hold(LinkHold.SYNC)
    hold(LinkHold.PAGE)
    start()
    ready()

    clock.post { link.releaseRuntimeHolds() }
    clock.advance()

    assertEquals(setOf(LinkHold.SYNC), link.held)
    assertFalse(opened.single().closed)
    assertEquals(WatchState.CONNECTED, link.state)
  }

  @Test
  fun aRuntimeThatGoesWithNoSyncClosesTheLink() {
    hold(LinkHold.PAGE)
    ready()

    clock.post { link.releaseRuntimeHolds() }
    clock.advance()

    assertTrue(opened.single().closed)
    assertEquals(WatchState.STOPPED, link.state)
  }

  @Test
  fun aPlanAskedForWithFourSyncMessagesWaitingGoesNext() {
    hold(LinkHold.SYNC)
    ready()
    val library = opened.single()
    for (n in 0..4) sync("batch $n")
    assertEquals(listOf<Any?>("batch 0"), library.names())

    send("plan")
    library.answer(0)

    assertEquals(listOf<Any?>("batch 0", "plan"), library.names())
    library.answer(1)
    assertEquals(listOf<Any?>("batch 0", "plan", "batch 1"), library.names())
  }

  @Test
  fun noSyncMessageStartsWhileALiftHoldIsOpen() {
    hold(LinkHold.SYNC)
    start()
    ready()
    val library = opened.single()

    sync("batch")
    send("plan")
    library.answer(0)

    assertEquals(listOf<Any?>("plan"), library.names())
    release(LinkHold.LIFT)
    assertEquals(listOf<Any?>("plan", "batch"), library.names())
  }

  @Test
  fun aSyncMessageInFlightWhenALiftStartsIsAnsweredAndTheNextWaits() {
    hold(LinkHold.SYNC)
    ready()
    val library = opened.single()
    sync("batch 0")
    sync("batch 1")

    start()
    library.answer(0)

    assertEquals(listOf(SendResult.SENT), results)
    assertEquals(listOf<Any?>("batch 0"), library.names())
  }

  @Test
  fun aSyncMessageOverTheLimitIsRefusedBeforeTheLibrarySeesIt() {
    hold(LinkHold.SYNC)
    ready()
    val library = opened.single()

    sync("too big", bytes = SYNC_MESSAGE_LIMIT_BYTES + 1)
    assertEquals(listOf(SendResult.TOO_LARGE), results)
    assertTrue(library.sent.isEmpty())

    sync("at the limit", bytes = SYNC_MESSAGE_LIMIT_BYTES)
    assertEquals(listOf<Any?>("at the limit"), library.names())
  }

  @Test
  fun aSyncMessageThatCannotBeMeasuredIsRefused() {
    hold(LinkHold.SYNC)
    ready()

    sync("unreadable", bytes = -1)

    assertEquals(listOf(SendResult.FAILED), results)
    assertTrue(opened.single().sent.isEmpty())
  }

  @Test
  fun aSectionAcknowledgementWithNoJavaScriptListenerReachesTheEnginesHandler() {
    val toEngine = mutableListOf<Map<String, Any?>>()
    link.listener = null
    link.sections = { toEngine += it }
    hold(LinkHold.SYNC)
    ready()

    watchSays(SECTION_ACKNOWLEDGEMENT)

    assertEquals(listOf(mapOf<String, Any?>("k" to SECTION_ACKNOWLEDGEMENT, "w" to "7")), toEngine)
  }

  @Test
  fun sectionMessagesGoToTheEngineAndJavaScriptNamingTheWatchAndALiftsGoAsTheyCame() {
    val toEngine = mutableListOf<Map<String, Any?>>()
    link.sections = { toEngine += it }
    start()
    ready()

    watchSays(SECTION_ACKNOWLEDGEMENT)
    watchSays(HELLO)
    watchSays("press")

    assertEquals(listOf(mapOf<String, Any?>("k" to SECTION_ACKNOWLEDGEMENT, "w" to "7")), toEngine)
    assertEquals(
      listOf(
        mapOf<String, Any?>("k" to SECTION_ACKNOWLEDGEMENT, "w" to "7"),
        mapOf<String, Any?>("k" to HELLO, "w" to "7"),
        mapOf<String, Any?>("k" to "press"),
      ),
      heard,
    )
  }

  @Test
  fun aSectionMessageGoesToJavaScriptWhileNoEngineHandlerIsInstalled() {
    start()
    ready()

    watchSays(SECTION_ACKNOWLEDGEMENT)

    assertEquals(listOf(mapOf<String, Any?>("k" to SECTION_ACKNOWLEDGEMENT, "w" to "7")), heard)
  }

  private fun infoCall(): MutableList<Triple<Map<String, Boolean>, Map<String, Int?>, Set<String>>> {
    val got = mutableListOf<Triple<Map<String, Boolean>, Map<String, Int?>, Set<String>>>()
    clock.post { link.info(listOf(LIFT_APP)) { _, installed, versions, unknown -> got += Triple(installed, versions, unknown) } }
    clock.advance()
    return got
  }

  @Test
  fun aShortDropDuringASendDoesNotHoldTheNextMessageForTheFullTimeout() {
    start()
    ready()
    val library = opened.single()
    send("plan")
    send("place")
    assertEquals(1, library.sent.size)

    clock.advance(1_000)
    library.connected(emptyList())
    library.deviceEvents.forEach { it(false) }
    clock.advance()
    assertEquals(listOf(SendResult.FAILED), results)

    clock.advance(3_000)
    library.connected(listOf(watch))
    library.deviceEvents.forEach { it(true) }
    clock.advance(2_000)

    assertEquals(6_000L, clock.now)
    assertEquals(listOf("plan", "place"), library.sent.map { it.second["k"] })
    assertEquals(listOf(watch.id, watch.id), library.sentTo)
  }

  @Test
  fun aLateAnswerToTheDroppedSendDoesNotSettleTheNextOne() {
    start()
    ready()
    val library = opened.single()
    send("plan")
    send("place")
    library.connected(emptyList())
    library.deviceEvents.forEach { it(false) }
    clock.advance()
    library.connected(listOf(watch))
    library.deviceEvents.forEach { it(true) }
    clock.advance(1_000)

    // Held for the quiet period: nothing is sent yet, and the dropped send's answer ends the hold.
    assertEquals(1, library.sent.size)
    library.sendAnswers[0](MESSAGE_SUCCESS)
    clock.advance()

    assertEquals(2, library.sent.size)
    assertEquals(listOf(SendResult.FAILED), results)
  }

  @Test
  fun aMessageWaitingThroughADropIsNeverSentToADifferentDevice() {
    val bikeComputer = WatchDevice(3, "Bike computer")
    devicesToOpen = listOf(watch, bikeComputer)
    liftOn = setOf(watch.id, bikeComputer.id)
    start()
    ready()
    val library = opened.single()
    send("plan")
    send("place")

    library.connected(listOf(bikeComputer))
    library.deviceEvents.forEach { it(false) }
    clock.advance(6_000)

    assertEquals(listOf("plan"), library.sent.map { it.second["k"] })
    assertEquals(listOf(SendResult.FAILED, SendResult.NO_WATCH), results)
  }

  @Test
  fun aDeviceThatDropsWhileNotFollowedLeavesTheSendInFlight() {
    val bikeComputer = WatchDevice(3, "Bike computer")
    devicesToOpen = listOf(watch, bikeComputer)
    start()
    ready()
    val library = opened.single()
    send("plan")

    library.deviceEventsById.getValue(bikeComputer.id)(false)
    clock.advance()
    library.connected(listOf(watch))
    clock.advance()

    assertEquals(emptyList<String>(), results)
  }

  @Test
  fun aQuestionTheLibraryNeverAnswersEndsUnknownAtItsLimit() {
    start()
    ready()
    opened.single().answersInfo = false
    val got = infoCall()
    assertEquals(0, got.size)

    clock.advance(INFO_LIMIT_MS)

    assertEquals(1, got.size)
    assertEquals(false, got.single().first[LIFT_APP])
    assertEquals(setOf(LIFT_APP), got.single().third)
  }

  @Test
  fun aQuestionOpenWhenTheWatchDropsEndsUnknownAtOnce() {
    start()
    ready()
    val library = opened.single()
    library.answersInfo = false
    val got = infoCall()

    library.connected(emptyList())
    library.deviceEvents.forEach { it(false) }
    clock.advance()

    assertEquals(setOf(LIFT_APP), got.single().third)
    library.infoAnswers.forEach { it(true, 3) }
    clock.advance(INFO_LIMIT_MS)
    assertEquals(1, got.size)
  }

  @Test
  fun aQuestionOpenWhenTheLinkClosesEndsUnknown() {
    start()
    ready()
    opened.single().answersInfo = false
    val got = infoCall()

    stop()

    assertEquals(setOf(LIFT_APP), got.single().third)
  }

  @Test
  fun anAnsweredQuestionNamesNothingUnknown() {
    start()
    ready()
    val got = infoCall()

    assertEquals(mapOf(LIFT_APP to true), got.single().first)
    assertEquals(emptySet<String>(), got.single().third)
  }

  @Test
  fun aDeviceThatNeverAnswersIsUnknownNotMissingAndIsAskedAgainOnTheSlowTick() {
    val bikeComputer = WatchDevice(3, "Bike computer")
    devicesToOpen = listOf(bikeComputer, watch)
    liftOn = setOf(watch.id)
    lostAnswers = setOf(watch.id)
    start()
    ready()
    val library = opened.single()
    assertEquals(listOf(bikeComputer.id, watch.id), library.infoAsks)

    // The bike is known to lack the screen, and the watch's answer is lost. Past the limit the
    // watch is unknown rather than missing, so the link follows it, and it is not asked again yet.
    clock.advance(LIFT_ASK_LIMIT_MS)
    send("plan")
    assertEquals(listOf(watch.id), library.sentTo)
    library.sendAnswers.single()(MESSAGE_SUCCESS)
    clock.advance()
    assertEquals(listOf(bikeComputer.id, watch.id), library.infoAsks)

    clock.advance(LIFT_ASK_RETRY_MS - 1)
    assertEquals(listOf(bikeComputer.id, watch.id), library.infoAsks)
    clock.advance(1)

    // On the slow tick the watch is asked again, and this time it answers.
    assertEquals(listOf(bikeComputer.id, watch.id, watch.id), library.infoAsks)
    send("lap")
    assertEquals(listOf(watch.id, watch.id), library.sentTo)
    assertEquals(WatchState.CONNECTED, link.state)
  }
}

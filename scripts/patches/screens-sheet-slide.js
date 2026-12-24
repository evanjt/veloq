#!/usr/bin/env node
// Reads `node_modules` on purpose: this patches the installed package, which is the
// environment and not a tracked file.
//
// Material's Android sheet behaviour reports where the sheet is on every frame it moves, to every
// callback it holds, and react-native-screens drops it: both of its callbacks leave `onSlide`
// empty, and the screen emits only the detent the sheet settles at. Anything that follows the
// finger between two stops, such as a layer fading as the sheet rises, then jumps when the sheet
// settles. This gives the Android screen a `topSheetSlide` event carrying Material's offset, 0 at
// the lowest detent and 1 at the highest, registered with the view manager and the Fabric spec
// as `onSheetSlide`. Events for one screen coalesce, so a frame carries the newest position.
//
// The screen registers its own callback rather than filling the delegate's, so no two patches
// edit one file.
//
// The same files carry the other half: a `sheetStopRequest` prop, which asks an open form sheet to
// settle at one of its stops. The shipped sheet reads `sheetInitialDetentIndex` once, as it is
// built, so a stop asked for afterwards otherwise means presenting the sheet again. A request is
// `sequence * 8 + index`, with the sequence from 1 up and 0 meaning none, so asking for the stop
// last asked for still changes the prop after a drag has moved the sheet off it. A change is acted
// on when the sheet is laid out on a form sheet screen, as Material animates a state change, and
// the stop it settles at comes back through the detent event the screen already sends.
const { definePatch, runCli } = require('./lib');

const VERSION = '4.30.1';

const SCREEN_FILE = 'android/src/main/java/com/swmansion/rnscreens/Screen.kt';
const MANAGER_FILE = 'android/src/main/java/com/swmansion/rnscreens/ScreenViewManager.kt';
const SPEC_FILE = 'src/fabric/ScreenNativeComponent.ts';
const EVENT_FILE = 'android/src/main/java/com/swmansion/rnscreens/events/SheetSlideEvent.kt';
const OBSERVER_FILE =
  'android/src/main/java/com/swmansion/rnscreens/bottomsheet/SheetSlideObserver.kt';

const EVENT_SOURCE = `package com.swmansion.rnscreens.events

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.events.Event

/** Where a sheet is as it moves, 0 at its lowest detent and 1 at its highest. */
class SheetSlideEvent(
    surfaceId: Int,
    viewId: Int,
    val offset: Float,
) : Event<SheetSlideEvent>(surfaceId, viewId) {
    override fun getEventName() = EVENT_NAME

    // Only the newest position of a sheet matters, so its events coalesce.
    override fun getCoalescingKey(): Short = 0

    override fun getEventData(): WritableMap? =
        Arguments.createMap().apply {
            putDouble("offset", offset.toDouble())
        }

    companion object {
        const val EVENT_NAME = "topSheetSlide"
    }
}
`;

const OBSERVER_SOURCE = `package com.swmansion.rnscreens.bottomsheet

import android.view.View
import com.facebook.react.uimanager.UIManagerHelper
import com.google.android.material.bottomsheet.BottomSheetBehavior
import com.swmansion.rnscreens.Screen
import com.swmansion.rnscreens.events.SheetSlideEvent

/**
 * Sends a sheet's position as Material reports it on each frame the sheet moves: 0 at the lowest
 * detent, 1 at the highest, in proportion to the distance between, and below 0 as it hides.
 */
internal class SheetSlideObserver(
    private val screen: Screen,
) : BottomSheetBehavior.BottomSheetCallback() {
    override fun onStateChanged(
        bottomSheet: View,
        newState: Int,
    ) = Unit

    override fun onSlide(
        bottomSheet: View,
        slideOffset: Float,
    ) {
        val surfaceId = UIManagerHelper.getSurfaceId(screen.reactContext)
        screen.reactEventDispatcher?.dispatchEvent(SheetSlideEvent(surfaceId, screen.id, slideOffset))
    }
}
`;

/** Each file's slide edits as the package ships the lines and as the patch leaves them. */
const SLIDE_FILES = [
  {
    file: SCREEN_FILE,
    hash: '6dce24fd530949ce402926b02838b3c9a5fbe2173b5f013e2ec493dfb991c436',
    edits: [
      [
        'import com.swmansion.rnscreens.bottomsheet.SheetDetents\n',
        'import com.swmansion.rnscreens.bottomsheet.SheetDetents\n' +
          'import com.swmansion.rnscreens.bottomsheet.SheetSlideObserver\n',
      ],
      [
        '    internal val sheetAnimationCoordinator: SheetAnimationCoordinator by lazy { SheetAnimationCoordinator(this) }\n',
        '    internal val sheetAnimationCoordinator: SheetAnimationCoordinator by lazy { SheetAnimationCoordinator(this) }\n' +
          '    private val sheetSlideObserver = SheetSlideObserver(this)\n',
      ],
      [
        `        if (usesFormSheetPresentation()) {
            fragment?.asScreenStackFragment()?.sheetDelegate?.let {
`,
        `        if (usesFormSheetPresentation()) {
            sheetBehavior?.addBottomSheetCallback(sheetSlideObserver)
            fragment?.asScreenStackFragment()?.sheetDelegate?.let {
`,
      ],
    ],
  },
  {
    file: MANAGER_FILE,
    hash: '38f9e8e2d3a633e4acd10c896b0e9746751341af3dafb6501321319be446ba59',
    edits: [
      [
        'import com.swmansion.rnscreens.events.SheetDetentChangedEvent\n',
        'import com.swmansion.rnscreens.events.SheetDetentChangedEvent\n' +
          'import com.swmansion.rnscreens.events.SheetSlideEvent\n',
      ],
      [
        '            SheetDetentChangedEvent.EVENT_NAME to hashMapOf("registrationName" to "onSheetDetentChanged"),\n',
        '            SheetDetentChangedEvent.EVENT_NAME to hashMapOf("registrationName" to "onSheetDetentChanged"),\n' +
          '            SheetSlideEvent.EVENT_NAME to hashMapOf("registrationName" to "onSheetSlide"),\n',
      ],
    ],
  },
  {
    file: SPEC_FILE,
    hash: '4d673a5057a6e1563cec39bd167cead78611e7d5e942c9738884171213f8b206',
    edits: [
      [
        `type SheetDetentChangedEvent = Readonly<{
  index: CT.Int32;
  isStable: boolean;
}>;
`,
        `type SheetDetentChangedEvent = Readonly<{
  index: CT.Int32;
  isStable: boolean;
}>;

type SheetSlideEvent = Readonly<{
  offset: CT.Float;
}>;
`,
      ],
      [
        `  onSheetDetentChanged?:
    | CT.DirectEventHandler<SheetDetentChangedEvent>
    | undefined;
`,
        `  onSheetDetentChanged?:
    | CT.DirectEventHandler<SheetDetentChangedEvent>
    | undefined;
  onSheetSlide?: CT.DirectEventHandler<SheetSlideEvent> | undefined;
`,
      ],
    ],
  },
];

/** The stop request's edits to the same files, applied after the slide ones. */
const STOP_EDITS = {
  [SCREEN_FILE]: [
    [
      '    var sheetInitialDetentIndex: Int = 0\n',
      `    var sheetInitialDetentIndex: Int = 0

    /**
     * A stop asked for from JavaScript while the sheet is open: \`sequence * 8 + index\`, 0 for none.
     * The sequence makes a request for the stop last asked for a change, so it acts after a drag.
     */
    var sheetStopRequest: Int = 0
        set(value) {
            if (field == value) return
            field = value
            applySheetStopRequest(value)
        }

    private fun applySheetStopRequest(request: Int) {
        if (request <= 0 || !isNativeStackScreen || !usesFormSheetPresentation()) return
        val behavior = sheetBehavior ?: return
        if (!isLaidOut) return
        val index = request and 7
        if (index >= sheetDetents.count) return
        behavior.state = sheetDetents.sheetStateFromIndex(index)
    }
`,
    ],
  ],
  [MANAGER_FILE]: [
    [
      `    override fun setSheetInitialDetent(
        view: Screen,
        value: Int,
    ) {
        view.sheetInitialDetentIndex = value
    }
`,
      `    override fun setSheetInitialDetent(
        view: Screen,
        value: Int,
    ) {
        view.sheetInitialDetentIndex = value
    }

    override fun setSheetStopRequest(
        view: Screen,
        value: Int,
    ) {
        view.sheetStopRequest = value
    }
`,
    ],
  ],
  [SPEC_FILE]: [
    [
      '  sheetInitialDetent?: CT.WithDefault<CT.Int32, 0>;\n',
      '  sheetInitialDetent?: CT.WithDefault<CT.Int32, 0>;\n  sheetStopRequest?: CT.WithDefault<CT.Int32, 0>;\n',
    ],
  ],
};

// A tree patched before the stop request existed is read back to what the package ships, and
// brought to the current edits.
const FILES = SLIDE_FILES.map((file) => ({
  ...file,
  superseded: [file.edits],
  edits: [...file.edits, ...STOP_EDITS[file.file]],
}));

const EXTRA_FILES = [
  { file: EVENT_FILE, source: EVENT_SOURCE },
  { file: OBSERVER_FILE, source: OBSERVER_SOURCE },
];

const patch = definePatch({
  id: 'screens-sheet-slide',
  label: 'Screens sheet slide patch',
  sourceName: 'Screens',
  package: 'react-native-screens',
  version: VERSION,
  files: FILES,
  extraFiles: EXTRA_FILES,
});

if (require.main === module) runCli('screens-sheet-slide', patch.applyPatch);

module.exports = { ...patch, EXTRA_FILES };

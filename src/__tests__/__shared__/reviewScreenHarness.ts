/**
 * Module stand-ins for rendering the recording review screen, each reading mutable state so
 * one test file can give each describe its own router params, insets, save hook and surfaces.
 *
 * Call the factories from `jest.mock`, `resetReviewScreen()` from a top-level `beforeEach`, and
 * set `reviewScreen` per describe. A `stub` mode answers with a fixed stand-in and an `actual`
 * mode delegates to the real module; each field resets to what most of the screen's tests use.
 */
import { createElement } from 'react';

type Insets = { top: number; bottom: number; left: number; right: number };
type Mode = 'stub' | 'actual';
export type ReviewSaveResult = Record<string, unknown>;

interface ReviewScreenState {
  /** What `useLocalSearchParams` returns. */
  params: Record<string, string | undefined>;
  /** What `useSegments` returns, or null for the router's own answer. */
  segments: string[] | null;
  insets: Insets;
  /** What `useReviewSave` returns for the arguments the screen passes. */
  save: (args: unknown) => ReviewSaveResult;
  /** `stub` draws nothing in place of the map hero; `actual` draws the real one. */
  hero: Mode;
  /** `stub` answers every upload permission read with scope granted. */
  uploadPermission: Mode;
  /** `stub` makes the `medium` and `success` impacts no-ops. */
  haptics: Mode;
  /** `stub` makes `clearRecordingBackup` resolve without touching a file. */
  clearBackup: Mode;
  /** `memory` keeps every file in `reviewFiles` under `/mock/docs/`; `standIn` keeps none. */
  files: 'standIn' | 'memory';
  /** `actual` runs React Navigation's own `useNavigation` and `usePreventRemove`. */
  navigation: Mode;
  /** `stub` holds no recording in the library and holds nothing of other athletes. */
  library: Mode;
  /** `actual` runs the navigation module's `goBack` through the stand-in router. */
  goBack: Mode;
  /** The answer every opened sheet gives, or null for the real sheet request. */
  sheetAnswer: { kind: 'selected'; value: string } | null;
}

/** The save hook's return, settled and idle. */
export function idleReviewSave(): ReviewSaveResult {
  return {
    isUploading: false,
    isProcessing: false,
    leaving: false,
    saveError: null,
    handleSave: jest.fn(),
    handleDiscard: jest.fn(),
    clearSaveError: jest.fn(),
  };
}

function initialState(): ReviewScreenState {
  return {
    params: {},
    segments: null,
    insets: { top: 0, bottom: 0, left: 0, right: 0 },
    save: idleReviewSave,
    hero: 'stub',
    uploadPermission: 'stub',
    haptics: 'actual',
    clearBackup: 'actual',
    files: 'standIn',
    navigation: 'stub',
    library: 'actual',
    goBack: 'stub',
    sheetAnswer: null,
  };
}

export const reviewScreen: ReviewScreenState = initialState();

/** Calls the screen made to the router and the navigation module. */
export const reviewNav = {
  push: jest.fn(),
  back: jest.fn(),
  /** `router.replace` and `replaceTo` both land here. */
  replace: jest.fn(),
  returnTo: jest.fn(),
  navigateTo: jest.fn(),
  goBack: jest.fn(),
  /** The options of every `Stack.Screen` render. */
  stackScreen: jest.fn(),
};

/** The props of the last map hero render. */
export const reviewHero: { props: Record<string, unknown> | null } = { props: null };

/** The files the `memory` file system holds, keyed by path. */
export const reviewFiles = new Map<string, string>();

export function resetReviewScreen(): void {
  Object.assign(reviewScreen, initialState());
  for (const spy of Object.values(reviewNav)) spy.mockClear();
  reviewHero.props = null;
  reviewFiles.clear();
}

export function expoRouterMock(): Record<string, unknown> {
  const actualRouter = jest.requireActual('expo-router');
  return {
    ...actualRouter,
    router: {
      push: (...a: unknown[]) => reviewNav.push(...a),
      back: (...a: unknown[]) => reviewNav.back(...a),
      replace: (...a: unknown[]) => reviewNav.replace(...a),
      canGoBack: () => true,
    },
    useLocalSearchParams: () => reviewScreen.params,
    useSegments: () => {
      const routed = actualRouter.useSegments();
      return reviewScreen.segments ?? routed;
    },
    Stack: {
      Screen: ({ options }: { options: Record<string, unknown> }) => {
        reviewNav.stackScreen(options);
        return null;
      },
    },
  };
}

export function navigationMock(): Record<string, unknown> {
  return {
    navigateTo: (...a: unknown[]) => reviewNav.navigateTo(...a),
    replaceTo: (...a: unknown[]) => reviewNav.replace(...a),
    returnTo: (...a: unknown[]) => reviewNav.returnTo(...a),
    goBack: () =>
      reviewScreen.goBack === 'actual'
        ? jest.requireActual('@/shared/app/navigation').goBack()
        : reviewNav.goBack(),
  };
}

export function safeAreaMock(): Record<string, unknown> {
  return {
    ...jest.requireActual('react-native-safe-area-context'),
    useSafeAreaInsets: () => ({ ...reviewScreen.insets }),
  };
}

export function hapticsMock(): Record<string, unknown> {
  const actual = jest.requireActual('@/shared/ui/haptics');
  return {
    ...actual,
    medium: jest.fn(() => (reviewScreen.haptics === 'stub' ? undefined : actual.medium())),
    success: jest.fn(() => (reviewScreen.haptics === 'stub' ? undefined : actual.success())),
  };
}

export function recordingBackupMock(): Record<string, unknown> {
  const actual = jest.requireActual('@/features/recording/lib/storage/recordingBackup');
  return {
    ...actual,
    clearRecordingBackup: jest.fn(async (...a: unknown[]) =>
      reviewScreen.clearBackup === 'stub' ? undefined : actual.clearRecordingBackup(...a)
    ),
  };
}

/**
 * Outside `memory` mode each call answers as the setup's shared stand-in does: nothing exists and
 * nothing written is kept. In `memory` mode the file system keeps files in `reviewFiles`, and what
 * it does not keep falls through to the real module.
 */
export function fileSystemMock(): Record<string, unknown> {
  const actualFiles = jest.requireActual('expo-file-system/legacy');
  const inMemory = () => reviewScreen.files === 'memory';
  const realOr =
    (name: string, standIn: unknown) =>
    (...a: unknown[]) =>
      inMemory() ? actualFiles[name](...a) : standIn;
  return {
    ...actualFiles,
    get documentDirectory() {
      return inMemory() ? '/mock/docs/' : 'file:///docs/';
    },
    get cacheDirectory() {
      return inMemory() ? actualFiles.cacheDirectory : 'file:///cache/';
    },
    getInfoAsync: jest.fn(async (path: string) =>
      inMemory() ? { exists: reviewFiles.has(path) } : { exists: false, isDirectory: false }
    ),
    makeDirectoryAsync: jest.fn(realOr('makeDirectoryAsync', Promise.resolve(undefined))),
    writeAsStringAsync: jest.fn(async (path: string, data: string) => {
      if (inMemory()) reviewFiles.set(path, data);
    }),
    readAsStringAsync: jest.fn(async (path: string) => (inMemory() ? reviewFiles.get(path) : '')),
    readDirectoryAsync: jest.fn(realOr('readDirectoryAsync', Promise.resolve([]))),
    deleteAsync: jest.fn(async (path: string) => {
      if (inMemory()) reviewFiles.delete(path);
    }),
    copyAsync: jest.fn(realOr('copyAsync', Promise.resolve(undefined))),
    moveAsync: jest.fn(async (move: { from: string; to: string }) => {
      if (!inMemory()) return;
      const content = reviewFiles.get(move.from);
      if (content === undefined) throw new Error('ENOENT');
      reviewFiles.set(move.to, content);
      reviewFiles.delete(move.from);
    }),
    downloadAsync: jest.fn(realOr('downloadAsync', undefined)),
    uploadAsync: jest.fn(realOr('uploadAsync', undefined)),
  };
}

/**
 * Outside `actualFiles` mode the screen's navigation hooks answer as the setup's shared stand-in does,
 * so the screen renders with no navigator around it.
 */
export function reactNavigationMock(): Record<string, unknown> {
  const actualNavigation = jest.requireActual('expo-router/react-navigation');
  return {
    ...actualNavigation,
    useNavigation: (...a: unknown[]) =>
      reviewScreen.navigation === 'actual'
        ? actualNavigation.useNavigation(...a)
        : { dispatch: jest.fn() },
    usePreventRemove: (...a: unknown[]) =>
      reviewScreen.navigation === 'actual' ? actualNavigation.usePreventRemove(...a) : undefined,
  };
}

export function recordingLibraryMock(): Record<string, unknown> {
  const actual = jest.requireActual('@/features/recording/lib/storage/recordingLibrary');
  const stubs: Record<string, unknown> = {
    holdsRecordingStartingIn: jest.fn(() => false),
    holdRecordingsOfOtherAthletes: jest.fn(async () => undefined),
  };
  const library: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(actual), ...Object.keys(stubs)])) {
    Object.defineProperty(library, key, {
      enumerable: true,
      get: () => (reviewScreen.library === 'stub' ? stubs[key] : actual[key]),
    });
  }
  return library;
}

export function recordingBarrelMock(): Record<string, unknown> {
  const barrel = require('./recordingBarrelStub').withRecordingOverrides();
  const grantedScope = (selector: (state: object) => unknown) =>
    selector({ recordingWithoutScope: false, continueWithoutScope: jest.fn() });
  return new Proxy(barrel, {
    get: (target, name) =>
      name === 'useUploadPermissionStore' && reviewScreen.uploadPermission === 'stub'
        ? grantedScope
        : target[name],
  });
}

export function reviewMapHeroMock(): Record<string, unknown> {
  return {
    ReviewMapHero: (props: Record<string, unknown>) => {
      reviewHero.props = props;
      if (reviewScreen.hero === 'stub') return null;
      const { ReviewMapHero } = jest.requireActual('@/features/recording/components/ReviewMapHero');
      return createElement(ReviewMapHero, props);
    },
  };
}

export function reviewSaveMock(): Record<string, unknown> {
  return { useReviewSave: (args: unknown) => reviewScreen.save(args) };
}

export function sheetRequestMock(): Record<string, unknown> {
  const actual = jest.requireActual('@/shared/app/sheetRequest');
  return {
    ...actual,
    useSheetOpener: () => {
      const open = actual.useSheetOpener();
      const answer = reviewScreen.sheetAnswer;
      return answer ? async () => answer : open;
    },
  };
}

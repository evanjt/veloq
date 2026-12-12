/**
 * Modules as `config/jest.nativeMocks.js` and `config/jest.sharedMocks.js` leave them. A file that
 * mocks a module in one `describe` and not in another takes the matching function here as the
 * unmocked variant, because `jest.requireActual` returns the real module, which needs a native
 * binding or defines properties a spy cannot replace.
 */
import React from 'react';
import { View } from 'react-native';

const StandInWebView = React.forwardRef(function StandInWebView(
  props: Record<string, unknown> & { children?: React.ReactNode },
  ref: React.Ref<unknown>
) {
  React.useImperativeHandle(
    ref,
    () => ({
      injectJavaScript: jest.fn(),
      postMessage: jest.fn(),
      reload: jest.fn(),
      stopLoading: jest.fn(),
    }),
    []
  );
  const forwarded: Record<string, unknown> = { testID: props.testID ?? 'webview' };
  for (const key of Object.keys(props)) {
    if (key.startsWith('on') && typeof props[key] === 'function') forwarded[key] = props[key];
  }
  return React.createElement(View, forwarded, props.children);
});
StandInWebView.displayName = 'WebView';

export function webViewStandIn(): { WebView: typeof StandInWebView } {
  return { WebView: StandInWebView };
}

/** `expo-file-system/legacy` with the directories set and every call answering an empty store. */
export function fileSystemLegacyStandIn(): Record<string, unknown> {
  return {
    ...jest.requireActual('expo-file-system/legacy'),
    documentDirectory: 'file:///docs/',
    cacheDirectory: 'file:///cache/',
    getInfoAsync: jest.fn(async () => ({ exists: false, isDirectory: false })),
    makeDirectoryAsync: jest.fn(async () => undefined),
    writeAsStringAsync: jest.fn(async () => undefined),
    readAsStringAsync: jest.fn(async () => ''),
    readDirectoryAsync: jest.fn(async () => []),
    deleteAsync: jest.fn(async () => undefined),
    copyAsync: jest.fn(async () => undefined),
    moveAsync: jest.fn(async () => undefined),
    downloadAsync: jest.fn(),
    uploadAsync: jest.fn(),
  };
}

/** `expo-router` with no navigator: every hook answers its resting value. */
export function routerStandIn(): Record<string, unknown> {
  const router = {
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
    navigate: jest.fn(),
    dismiss: jest.fn(),
    dismissAll: jest.fn(),
    dismissTo: jest.fn(),
    setParams: jest.fn(),
    canGoBack: () => false,
  };
  const Stack = Object.assign(() => null, { Screen: () => null });
  return {
    ...jest.requireActual('expo-router'),
    router,
    useRouter: () => router,
    useLocalSearchParams: () => ({}),
    useGlobalSearchParams: () => ({}),
    usePathname: () => '/',
    useSegments: () => [],
    useFocusEffect: () => undefined,
    useIsFocused: () => true,
    Stack,
  };
}

/** `expo-router/react-navigation` with no navigator behind `useNavigation` or `usePreventRemove`. */
export function reactNavigationStandIn(): Record<string, unknown> {
  return {
    ...jest.requireActual('expo-router/react-navigation'),
    useNavigation: () => ({ dispatch: jest.fn() }),
    usePreventRemove: () => undefined,
  };
}

/** `@expo/vector-icons` with every icon set drawing nothing, as the font loader needs a native asset. */
export function vectorIconsStandIn(): Record<string, unknown> {
  const icon = () => null;
  return new Proxy(
    { createIconSet: () => icon },
    { get: (target, property) => (property in target ? (target as never)[property] : icon) }
  );
}

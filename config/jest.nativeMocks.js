// Mocks for the three packages that need a native surface: WebView, Skia and
// Victory. Each renders as a plain View that keeps its children and its
// callbacks, so a render test can walk the tree and fire events without a GL
// context.
//
// Keep these free of renderer-specific behaviour. A component test built on
// them has to stay valid if the implementation changes underneath.

const React = require('react');
const { View } = require('react-native');
const {
  mockViewWithHandle,
  mockSkia,
  viewProps,
} = require('../src/__tests__/__shared__/nativeViewStandIns');

// A glyph renders a Text on device, which takes the accessibility props it is
// given, so the icon mock keeps them and a test can tell a hidden glyph from a
// read one.
const ICON_ACCESSIBILITY_PROPS = [
  'accessible',
  'accessibilityElementsHidden',
  'accessibilityLabel',
  'accessibilityRole',
  'importantForAccessibility',
];

function mockIcon(displayName) {
  const Component = React.forwardRef(function MockIcon(props, ref) {
    const forwarded = viewProps(props, 'icon');
    for (const key of ICON_ACCESSIBILITY_PROPS) {
      if (props[key] !== undefined) forwarded[key] = props[key];
    }
    // The real glyph draws its colour as text style, so a test can read it.
    // Flat object keeps `style.color` readable and any forwarded style survives.
    if (props.color !== undefined) {
      forwarded.style = Object.assign({}, ...[forwarded.style].flat(Infinity).filter(Boolean), {
        color: props.color,
      });
    }
    return React.createElement(View, { ref, ...forwarded }, props.children);
  });
  Component.displayName = displayName;
  return Component;
}

// The icon set loads its font through expo-font and expo-asset on mount, and
// under Jest the asset registry holds no font, so a mounted icon throws.
// One component behind both import paths, so a test finds the glyph the app draws by its type.
const mockMaterialCommunityIcons = mockIcon('MaterialCommunityIcons');

jest.mock('@expo/vector-icons', () => {
  const iconSets = [
    'AntDesign',
    'Entypo',
    'EvilIcons',
    'Feather',
    'FontAwesome',
    'FontAwesome5',
    'FontAwesome6',
    'Fontisto',
    'Foundation',
    'Ionicons',
    'MaterialCommunityIcons',
    'MaterialIcons',
    'Octicons',
    'SimpleLineIcons',
    'Zocial',
  ];
  const exports = { createIconSet: () => mockIcon('Icon') };
  for (const name of iconSets) {
    exports[name] = name === 'MaterialCommunityIcons' ? mockMaterialCommunityIcons : mockIcon(name);
  }
  return exports;
});

// The one icon set Paper loads by its own path, for the icons its fields draw.
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => ({
  __esModule: true,
  default: mockMaterialCommunityIcons,
}));

jest.mock('react-native-webview', () => ({
  WebView: mockViewWithHandle('WebView', 'webview', () => ({
    injectJavaScript: jest.fn(),
    postMessage: jest.fn(),
    reload: jest.fn(),
    stopLoading: jest.fn(),
  })),
}));

// In-app purchases reach the graph of anything that touches the `@/shared/app`
// barrel, which `Shimmer` does for `useTheme`, so every suite rendering a
// shimmer loads the native NitroModules binding and fails to start. The stub
// reports a store that is not connected, which is what `useDonation` treats as
// "tipping unavailable".
jest.mock('react-native-iap', () => ({
  useIAP: () => ({
    connected: false,
    products: [],
    fetchProducts: jest.fn().mockResolvedValue(undefined),
    requestPurchase: jest.fn().mockResolvedValue(undefined),
    finishTransaction: jest.fn().mockResolvedValue(undefined),
  }),
  ErrorCode: { UserCancelled: 'user-cancelled' },
}));

jest.mock('@shopify/react-native-skia', () => mockSkia());

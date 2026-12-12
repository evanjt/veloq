/**
 * Stand-ins for the native surfaces the global Jest setup mocks: a view that keeps its children and
 * its callbacks, and the Skia module built from those views. `config/jest.nativeMocks.js` registers
 * them for every suite. A suite that mocks Skia for one `describe` takes `mockSkia` from here, so
 * the variant it hands the other `describe`s is the one the setup would have built.
 *
 * Keep these free of renderer-specific behaviour. A component test built on them has to stay valid
 * if the implementation changes underneath.
 */
import React from 'react';
import { View, type ViewProps } from 'react-native';

type StandInProps = { children?: React.ReactNode; testID?: string };

// Style props on a map surface are MapLibre style objects, not React Native
// styles, so only callbacks and the testID are forwarded to the View.
export function viewProps(props: Record<string, unknown>, fallbackTestID: string): ViewProps {
  const forwarded: Record<string, unknown> = { testID: props.testID ?? fallbackTestID };
  for (const key of Object.keys(props)) {
    if (key.startsWith('on') && typeof props[key] === 'function') {
      forwarded[key] = props[key];
    }
  }
  return forwarded as ViewProps;
}

export function mockView(displayName: string, fallbackTestID: string) {
  const Component = React.forwardRef<React.ComponentRef<typeof View>, StandInProps>(
    function MockNativeView(props, ref) {
      return React.createElement(
        View,
        { ref, ...viewProps(props, fallbackTestID) },
        props.children
      );
    }
  );
  Component.displayName = displayName;
  return Component;
}

// Components whose ref is called imperatively need a handle, otherwise the
// first camera move throws on a plain View ref.
export function mockViewWithHandle(
  displayName: string,
  fallbackTestID: string,
  buildHandle: () => object
) {
  const Component = React.forwardRef<unknown, StandInProps>(function MockNativeView(props, ref) {
    React.useImperativeHandle(ref, buildHandle, []);
    return React.createElement(View, { ...viewProps(props, fallbackTestID) }, props.children);
  });
  Component.displayName = displayName;
  return Component;
}

export function mockSkia() {
  const Canvas = mockView('Canvas', 'skia-canvas');
  return {
    Canvas,
    Group: mockView('Group', 'skia-group'),
    Path: mockView('Path', 'skia-path'),
    Circle: mockView('Circle', 'skia-circle'),
    Rect: mockView('Rect', 'skia-rect'),
    RoundedRect: mockView('RoundedRect', 'skia-rounded-rect'),
    Line: mockView('Line', 'skia-line'),
    DashPathEffect: mockView('DashPathEffect', 'skia-dash-path-effect'),
    Text: mockView('Text', 'skia-text'),
    LinearGradient: mockView('LinearGradient', 'skia-linear-gradient'),
    Paint: mockView('Paint', 'skia-paint'),
    vec: (x: number, y: number) => ({ x, y }),
    Picture: mockView('Picture', 'skia-picture'),
    Skia: {
      Path: {
        Make: () => ({
          moveTo: jest.fn(),
          lineTo: jest.fn(),
          close: jest.fn(),
          toSVGString: () => '',
        }),
        MakeFromSVGString: () => null,
      },
      Color: (value: unknown) => value,
      // A chart that draws its grid as one recorded picture rather than as
      // nodes still has to record something for the render to complete.
      PictureRecorder: () => ({
        beginRecording: () => ({
          drawRect: jest.fn(),
          drawRRect: jest.fn(),
          drawCircle: jest.fn(),
          drawLine: jest.fn(),
          drawText: jest.fn(),
          drawPath: jest.fn(),
          save: jest.fn(),
          restore: jest.fn(),
          translate: jest.fn(),
          scale: jest.fn(),
          clipRect: jest.fn(),
        }),
        finishRecordingAsPicture: () => ({}),
      }),
      XYWHRect: (x: number, y: number, width: number, height: number) => ({ x, y, width, height }),
      RRectXY: (rect: unknown, rx: number, ry: number) => ({ rect, rx, ry }),
      Paint: () => ({
        setColor: jest.fn(),
        setAntiAlias: jest.fn(),
        setStrokeWidth: jest.fn(),
        setAlphaf: jest.fn(),
        setStyle: jest.fn(),
        setStrokeJoin: jest.fn(),
        setStrokeCap: jest.fn(),
      }),
    },
    PaintStyle: { Fill: 0, Stroke: 1 },
    ClipOp: { Difference: 0, Intersect: 1 },
    StrokeCap: { Butt: 0, Round: 1, Square: 2 },
    StrokeJoin: { Miter: 0, Round: 1, Bevel: 2 },
    useFont: () => null,
    matchFont: () => null,
  };
}

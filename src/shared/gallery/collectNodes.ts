import { StyleSheet } from 'react-native';
import type { AnnotatedNode, Rect } from './annotations';

interface Fiber {
  type: unknown;
  child: Fiber | null;
  sibling: Fiber | null;
  memoizedProps?: { style?: unknown } | null;
  stateNode?: unknown;
}

interface Measurable {
  measureInWindow: (cb: (x: number, y: number, width: number, height: number) => void) => void;
  __internalInstanceHandle?: Fiber;
}

function measure(instance: Measurable): Promise<Rect> {
  return new Promise((resolve) =>
    instance.measureInWindow((x, y, width, height) => resolve({ x, y, width, height }))
  );
}

/** The public instance of a host fiber, which both renderers expose differently. */
function instanceOf(fiber: Fiber): Measurable | undefined {
  const node = fiber.stateNode as
    (Measurable & { canonical?: { publicInstance?: Measurable } }) | null | undefined;
  const candidate = node?.canonical?.publicInstance ?? node ?? undefined;
  return candidate && typeof candidate.measureInWindow === 'function' ? candidate : undefined;
}

function hostFibers(root: Fiber): Fiber[] {
  const hosts: Fiber[] = [];
  const stack: Fiber[] = [root];
  while (stack.length > 0) {
    const fiber = stack.pop() as Fiber;
    if (typeof fiber.type === 'string') hosts.push(fiber);
    if (fiber.sibling && fiber !== root) stack.push(fiber.sibling);
    if (fiber.child) stack.push(fiber.child);
  }
  return hosts;
}

/**
 * Every host view and text under a rendered view, with its measured box relative to that
 * view and the style its props resolved to.
 */
export async function collectNodes(stage: Measurable): Promise<AnnotatedNode[]> {
  const root = stage.__internalInstanceHandle;
  if (!root) return [];
  const origin = await measure(stage);
  const nodes: AnnotatedNode[] = [];
  for (const fiber of hostFibers(root)) {
    const instance = instanceOf(fiber);
    const style = StyleSheet.flatten(fiber.memoizedProps?.style as never) as
      Record<string, unknown> | undefined;
    if (!instance || !style) continue;
    const box = await measure(instance);
    nodes.push({
      rect: { x: box.x - origin.x, y: box.y - origin.y, width: box.width, height: box.height },
      style,
      isText: typeof style.fontSize === 'number',
    });
  }
  return nodes;
}

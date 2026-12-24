/**
 * The host views above a node that a screen reader reads as one element. A press target is one,
 * and so is anything the host marks accessible, so a control inside one is not reached on its own.
 * An empty list is a control a screen reader reaches by itself.
 */
import type { ReactTestInstance } from 'react-test-renderer';

export function accessibleAncestors(node: ReactTestInstance): ReactTestInstance[] {
  const found: ReactTestInstance[] = [];
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (typeof parent.type === 'string' && parent.props.accessible === true) found.push(parent);
  }
  return found;
}

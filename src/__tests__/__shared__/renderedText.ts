/**
 * How many times a rendered tree states a piece of text. Each string a host node draws is read
 * once, so a nested `Text` is not counted again through its parent, and accessibility labels,
 * which nobody sees, are not read at all. A subtree whose testID is in `skip` is left out.
 */
import type { ReactTestRendererJSON } from 'react-test-renderer';

type Rendered = ReactTestRendererJSON | ReactTestRendererJSON[] | string | null;

function drawnStrings(node: Rendered, skip: ReadonlySet<string>, out: string[]): string[] {
  if (node === null) return out;
  if (typeof node === 'string') {
    out.push(node);
  } else if (Array.isArray(node)) {
    for (const child of node) drawnStrings(child, skip, out);
  } else if (!skip.has(node.props?.testID as string)) {
    for (const child of node.children ?? []) drawnStrings(child, skip, out);
  }
  return out;
}

export function countRenderedText(
  tree: Rendered,
  text: string,
  skip: readonly string[] = []
): number {
  return drawnStrings(tree, new Set(skip), []).join('\n').split(text).length - 1;
}

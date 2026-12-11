import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { render } from '@testing-library/react-native';

import { ChartLabel } from '@/shared/charts/ChartLabel';
import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import { typography } from '@/theme';

describe('ChartLabel', () => {
  it('draws the caption role in tabular figures at the dense cap', async () => {
    const tree = await render(<ChartLabel>12.5</ChartLabel>);
    const node = tree.UNSAFE_getByType(Text);
    const style = StyleSheet.flatten(node.props.style);
    expect(node.props.maxFontSizeMultiplier).toBe(DENSE_TEXT_SCALE);
    expect(style.fontSize).toBe(typography.caption.fontSize);
    expect(style.lineHeight).toBe(typography.caption.lineHeight);
    expect(style.fontVariant).toEqual(['tabular-nums']);
  });

  it('takes the primary ink when strong and lets the caller place it', async () => {
    const plain = await render(<ChartLabel>a</ChartLabel>);
    const strong = await render(
      <ChartLabel strong style={{ position: 'absolute' }}>
        b
      </ChartLabel>
    );
    const plainStyle = StyleSheet.flatten(plain.UNSAFE_getByType(Text).props.style);
    const strongStyle = StyleSheet.flatten(strong.UNSAFE_getByType(Text).props.style);
    expect(strongStyle.color).not.toBe(plainStyle.color);
    expect(strongStyle.position).toBe('absolute');
  });
});

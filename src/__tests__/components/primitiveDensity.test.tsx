/**
 * Scenario: shared containers and rows drew more padding than the screens they replaced.
 *
 * Expected behaviour: the primitives' padding defaults are pinned to the dense tokens, so a row
 * of text holds the tap-target height by its minimum and not by padding, and a compact card keeps
 * the wide-and-short inset panels had.
 */

import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { render } from '@testing-library/react-native';

import { Card } from '@/shared/ui/Card';
import { Row } from '@/shared/ui/Row';
import { spacing } from '@/theme';

jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
}));

const flat = (node: { props: { style?: unknown } }): Record<string, unknown> =>
  (StyleSheet.flatten(node.props.style as never) as Record<string, unknown>) ?? {};

describe('primitive padding defaults', () => {
  it('pads a row by the small step vertically and the medium step across', async () => {
    const { getByTestId } = await render(
      <Row testID="row" onPress={() => {}} behaviour="navigate" accessibilityLabel="Open">
        <Text>Details</Text>
      </Row>
    );
    expect(flat(getByTestId('row'))).toMatchObject({
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.md,
    });
  });

  it('pads a compact card by the small step vertically and the medium step across', async () => {
    const { getByTestId } = await render(
      <Card variant="outline" padding="compact" testID="c">
        <Text>x</Text>
      </Card>
    );
    expect(flat(getByTestId('c-body'))).toMatchObject({
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.md,
    });
  });

  it('keeps the medium and small card paddings', async () => {
    const { getByTestId } = await render(
      <>
        <Card variant="flat" padding="md" testID="md">
          <Text>x</Text>
        </Card>
        <Card variant="flat" padding="sm" testID="sm">
          <Text>x</Text>
        </Card>
      </>
    );
    const body = (id: string) => flat(getByTestId(`${id}-body`));
    expect(body('md').padding).toBe(spacing.md);
    expect(body('sm').padding).toBe(spacing.sm);
  });
});

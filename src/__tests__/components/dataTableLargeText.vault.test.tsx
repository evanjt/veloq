/**
 * Scenario: a data table sits in a phone-width card at the largest system text size.
 *
 * Expected behaviour: a cell figure stays whole on one line and shrinks to fit rather than
 * breaking mid-number, a header keeps to two lines at most and shrinks rather than breaking
 * mid-word, and both stop growing at the dense text cap.
 */

import React from 'react';
import { render, screen } from '@testing-library/react-native';

import { DataTable } from '@/shared/ui';
import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

const columns = ['No.', 'Stroke', 'Lengths'];
const rows = [{ key: 'a', cells: ['1', 'Breaststroke', '1:40'] }];

describe('DataTable at large text', () => {
  it('keeps each cell figure on one line, shrinking to fit', () => {
    render(<DataTable columns={columns} rows={rows} />);
    for (const cell of ['1', 'Breaststroke', '1:40']) {
      const node = screen.getByText(cell);
      expect(node.props.numberOfLines).toBe(1);
      expect(node.props.adjustsFontSizeToFit).toBe(true);
      expect(node.props.maxFontSizeMultiplier).toBe(DENSE_TEXT_SCALE);
    }
  });

  it('keeps each header to two lines, shrinking to fit', () => {
    render(<DataTable columns={columns} rows={rows} />);
    for (const header of columns) {
      const node = screen.getByText(header);
      expect(node.props.numberOfLines).toBe(2);
      expect(node.props.adjustsFontSizeToFit).toBe(true);
      expect(node.props.maxFontSizeMultiplier).toBe(DENSE_TEXT_SCALE);
    }
  });
});

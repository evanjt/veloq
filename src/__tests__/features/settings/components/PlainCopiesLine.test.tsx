/**
 * Scenario: a destination lists plain record copies beside a sealed one.
 *
 * Expected behaviour: the destination's row says how many are not encrypted
 * and opens the history at that destination. With none, the row says nothing.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import { PlainCopiesLine } from '@/features/settings/components/backup/PlainCopiesLine';

describe('PlainCopiesLine', () => {
  beforeEach(() => jest.clearAllMocks());

  it('names the count and opens the history at that destination', () => {
    render(<PlainCopiesLine carrier="webdav" count={3} />);
    const line = screen.getByTestId('backup-plain-copies-webdav');
    expect(screen.getByText('backup.plainCopiesHere')).toBeTruthy();
    fireEvent.press(line);
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/backup-history',
      params: { carrier: 'webdav' },
    });
  });

  it('shows nothing when the destination lists no plain copy', () => {
    render(<PlainCopiesLine carrier="webdav" count={0} />);
    expect(screen.queryByTestId('backup-plain-copies-webdav')).toBeNull();
  });
});

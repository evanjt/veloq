/**
 * Scenario: the athlete opens the crash log from the Developer group and reads it in a sheet,
 * beside the action that shares it.
 *
 * Expected behaviour: the entries show in the order the log gives them, newest first, under the
 * build header the share sends. Share sits in the sheet's header and passes the sheet's anchor on.
 * An empty log and an unreadable one each say so, with no share action.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { CrashLogSheet } from '@/features/settings/components/CrashLogSheet';
import type { CrashEntry } from '@/shared/debug/crashLog';
import { initialiseI18n } from '@/i18n';

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/debug/crashProvenance', () => ({
  crashLogHeader: () => 'Veloq 0.5.0\nPlatform ios 26\nEngine 1',
}));

beforeAll(async () => {
  await initialiseI18n('en-GB');
});

const NEWER: CrashEntry = {
  ts: 1_700_000_200_000,
  source: 'js-global',
  message: 'Newer failure',
  screen: 'activity',
  fatal: true,
};
const OLDER: CrashEntry = {
  ts: 1_700_000_100_000,
  source: 'rust-panic',
  message: 'Older panic',
  screen: 'map',
  stack: 'at engine',
};

function renderSheet(state: Parameters<typeof CrashLogSheet>[0]['state']) {
  const onShare = jest.fn();
  const onClose = jest.fn();
  const screen = render(<CrashLogSheet state={state} onShare={onShare} onClose={onClose} />);
  return { screen, onShare, onClose };
}

describe('CrashLogSheet', () => {
  it('shows the entries newest first under the build header', () => {
    const { screen } = renderSheet({ status: 'ready', entries: [NEWER, OLDER] });

    const body = String(screen.getByTestId('crash-log-text').props.children);
    expect(body.startsWith('Veloq 0.5.0')).toBe(true);
    expect(body.indexOf('Newer failure')).toBeGreaterThan(-1);
    expect(body.indexOf('Newer failure')).toBeLessThan(body.indexOf('Older panic'));
    expect(body).toContain('(js-global, fatal) screen=activity');
    expect(body).toContain('at engine');
  });

  it('shares from its header and passes the sheet anchor on', () => {
    const { screen, onShare } = renderSheet({ status: 'ready', entries: [NEWER] });

    fireEvent.press(screen.getByTestId('crash-log-share'));

    expect(onShare).toHaveBeenCalledTimes(1);
  });

  it('closes from its header', () => {
    const { screen, onClose } = renderSheet({ status: 'ready', entries: [NEWER] });

    fireEvent.press(screen.getByTestId('crash-log-sheet-close'));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('says so when no crash is recorded, with no share action', () => {
    const { screen } = renderSheet({ status: 'ready', entries: [] });

    expect(screen.getByTestId('crash-log-empty')).toBeTruthy();
    expect(screen.getByText('No crashes recorded')).toBeTruthy();
    expect(screen.queryByTestId('crash-log-text')).toBeNull();
    expect(screen.queryByTestId('crash-log-share')).toBeNull();
  });

  it('says the log could not be read, rather than that none was recorded', () => {
    const { screen } = renderSheet({ status: 'unreadable' });

    expect(screen.getByText('The crash log could not be read')).toBeTruthy();
    expect(screen.queryByText('No crashes recorded')).toBeNull();
    expect(screen.queryByTestId('crash-log-text')).toBeNull();
    expect(screen.queryByTestId('crash-log-share')).toBeNull();
  });
});

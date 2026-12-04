/**
 * Scenario: About printed the terms text beside the link to the terms page, and
 * a map-data credit that the Licences screen lists in full from one source table.
 *
 * Expected behaviour: About prints neither the terms text nor the map credit, and
 * its link to the website's terms page opens the one terms URL.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import AboutScreen from '@/app/about';
import { openExternal } from '@/shared/app/openExternal';
import { VELOQ_TERMS_URL } from '@/shared/app/supportLinks';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));
jest.mock('@/shared/app/openExternal', () => ({ openExternal: jest.fn() }));
jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));

describe('the About terms and map credit', () => {
  it('prints no terms card and no map-data credit', async () => {
    const { queryByTestId, queryByText } = await render(<AboutScreen />);
    expect(queryByTestId('about-terms')).toBeNull();
    expect(queryByText('about.termsTitle')).toBeNull();
    expect(queryByText('about.terms')).toBeNull();
    expect(queryByText('about.mapAttribution')).toBeNull();
    expect(queryByText('about.mapData')).toBeNull();
  });

  it('opens the website terms page through the one terms URL', async () => {
    const { getByTestId } = await render(<AboutScreen />);
    fireEvent.press(getByTestId('about-link-veloq-terms'));
    expect(openExternal).toHaveBeenCalledWith(VELOQ_TERMS_URL);
  });
});

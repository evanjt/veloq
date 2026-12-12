import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { DetailCardLinks } from '@/features/routes/components/section/DetailCardLinks';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key }),
}));

describe('DetailCardLinks', () => {
  it('opens the calendar, laps, history and export of the current section', async () => {
    const open = { calendar: jest.fn(), laps: jest.fn(), history: jest.fn(), export: jest.fn() };
    const view = await render(
      <DetailCardLinks
        subject="section"
        historyCount={3}
        onOpenCalendar={open.calendar}
        onOpenLaps={open.laps}
        onOpenHistory={open.history}
        onOpenExport={open.export}
      />
    );

    for (const name of ['calendar', 'laps', 'history', 'export']) {
      await fireEvent.press(view.getByTestId(`section-open-${name}`));
    }

    for (const press of Object.values(open)) expect(press).toHaveBeenCalledTimes(1);
  });

  it('draws one divider between each pair of rows', async () => {
    const view = await render(
      <DetailCardLinks
        subject="section"
        onOpenCalendar={jest.fn()}
        onOpenLaps={jest.fn()}
        onOpenHistory={jest.fn()}
        onOpenExport={jest.fn()}
      />
    );
    expect(view.getAllByTestId('row-divider')).toHaveLength(3);
  });

  it('leaves out the laps when no lap was ridden twice and the export when there is no line', async () => {
    const view = await render(
      <DetailCardLinks subject="section" onOpenCalendar={jest.fn()} onOpenHistory={jest.fn()} />
    );
    expect(view.queryByTestId('section-open-laps')).toBeNull();
    expect(view.queryByTestId('section-open-export')).toBeNull();
    expect(view.getByTestId('section-open-calendar')).toBeTruthy();
  });

  it('keeps a route to the calendar and the export', async () => {
    const view = await render(
      <DetailCardLinks subject="route" onOpenCalendar={jest.fn()} onOpenExport={jest.fn()} />
    );
    expect(view.getByTestId('route-open-calendar')).toBeTruthy();
    expect(view.getByTestId('route-open-export')).toBeTruthy();
    expect(view.queryByTestId('route-open-history')).toBeNull();
  });

  it('puts the history entry count on the history row', async () => {
    const view = await render(
      <DetailCardLinks
        subject="section"
        onOpenCalendar={jest.fn()}
        onOpenHistory={jest.fn()}
        historyCount={12}
      />
    );
    expect(view.getByText('sectionHistory.title · 12')).toBeTruthy();
  });

  it('leaves the count off when the section has no history entries', async () => {
    const view = await render(
      <DetailCardLinks subject="section" onOpenCalendar={jest.fn()} onOpenHistory={jest.fn()} />
    );
    expect(view.getByText('sectionHistory.title')).toBeTruthy();
  });
});

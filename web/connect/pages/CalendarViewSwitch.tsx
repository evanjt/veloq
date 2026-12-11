import { useTranslation } from 'react-i18next';

import type { CalendarView } from '../calendarPage';
import { SegmentedControl } from '../ui';

/** The Month, Week and Year switch, in the header at the right before the More menu. */
export function CalendarViewSwitch({
  view,
  onChange,
}: {
  view: CalendarView;
  onChange: (view: CalendarView) => void;
}) {
  const { t } = useTranslation();
  return (
    <SegmentedControl
      id="calendar-view"
      label={t('connectPage.calendar.view')}
      hideLabel
      value={view}
      options={[
        { value: 'month', label: t('connectPage.calendar.monthView') },
        { value: 'week', label: t('connectPage.calendar.week') },
        { value: 'year', label: t('connectPage.calendar.yearView') },
      ]}
      onChange={onChange}
    />
  );
}

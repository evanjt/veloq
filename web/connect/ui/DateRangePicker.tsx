// A date range field drawn by the component kit. The value is two calendar days as `YYYY-MM-DD`
// strings in the athlete's own day, never instants, so no time zone moves a day. A range with its
// first day chosen has a null second day until the second is chosen.
//
// The calendar's stylesheet loads with the field, which draws once it has.

import { DatePickerInput } from '@mantine/dates';

import { useSheet } from '../sheets';

export type DayRange = readonly [string | null, string | null];

export function DateRangePicker(props: {
  id?: string;
  label: string;
  value: DayRange;
  onChange: (value: DayRange) => void;
  openToDate?: string;
  minDate?: string;
  maxDate?: string;
  placeholder?: string;
  disabled?: boolean;
}) {
  const styled = useSheet('datePicker');
  if (!styled) return null;
  return (
    <DatePickerInput
      type="range"
      id={props.id}
      wrapperProps={{ 'data-kit': 'field' }}
      label={props.label}
      value={[props.value[0], props.value[1]]}
      onChange={(next) => props.onChange([next[0], next[1]])}
      {...(props.placeholder === undefined ? {} : { placeholder: props.placeholder })}
      {...(props.openToDate === undefined ? {} : { defaultDate: props.openToDate })}
      {...(props.minDate === undefined ? {} : { minDate: props.minDate })}
      {...(props.maxDate === undefined ? {} : { maxDate: props.maxDate })}
      {...(props.disabled === undefined ? {} : { disabled: props.disabled })}
    />
  );
}

import React from 'react';
import { useTranslation } from 'react-i18next';
import { SegmentedSwitch } from '@/shared/ui/SegmentedSwitch';

export type ChartXAxisMode = 'distance' | 'time';

interface ChartXAxisSwitchProps {
  value: ChartXAxisMode;
  onValueChange: (mode: ChartXAxisMode) => void;
}

/**
 * The activity chart's axis choice, Distance or Time, on the chart's control row
 * beside the stream chips. It is a segmented track sized to its two words, so it
 * sits beside the chips rather than above them.
 */
export const ChartXAxisSwitch = React.memo(function ChartXAxisSwitch({
  value,
  onValueChange,
}: ChartXAxisSwitchProps) {
  const { t } = useTranslation();
  return (
    <SegmentedSwitch<ChartXAxisMode>
      testID="chart-x-axis"
      fit="hug"
      value={value}
      onChange={onValueChange}
      options={[
        { value: 'distance', label: t('activity.xAxis.distance') },
        { value: 'time', label: t('activity.xAxis.time') },
      ]}
    />
  );
});

import { useTranslation } from 'react-i18next';

import { Icon } from '@/shared/ui/Icon';
import { PressTarget } from '@/shared/ui/PressTarget';
import { iconSize, slopToMinTapTarget } from '@/theme';

import { styles } from '../RecordingScreen.styles';

interface MapCollapseControlProps {
  collapsed: boolean;
  onToggle: () => void;
  surface: string;
  color: string;
}

const HIT_SLOP = slopToMinTapTarget(iconSize.lg, iconSize.lg);

/** The map's collapse control, at its bottom edge: drawn small, with a hit area at the platform minimum. */
export function MapCollapseControl({
  collapsed,
  onToggle,
  surface,
  color,
}: MapCollapseControlProps) {
  const { t } = useTranslation();
  return (
    <PressTarget
      testID="recording-map-collapse"
      onPress={onToggle}
      hitSlop={HIT_SLOP}
      accessibilityRole="button"
      accessibilityLabel={t(collapsed ? 'recording.expandMap' : 'recording.collapseMap')}
      accessibilityState={{ expanded: !collapsed }}
      style={[styles.mapCollapse, { backgroundColor: surface }]}
    >
      <Icon name={collapsed ? 'chevron-down' : 'chevron-up'} size={iconSize.md} color={color} />
    </PressTarget>
  );
}

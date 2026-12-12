import { useTranslation } from 'react-i18next';

import { IconButton } from '@/shared/ui/IconButton';
import { iconSize } from '@/theme';

import { styles } from '../RecordingScreen.styles';

interface MapCollapseControlProps {
  collapsed: boolean;
  onToggle: () => void;
  surface: string;
  color: string;
}

/** The map's collapse control, at its bottom edge: drawn small, with a hit area at the platform minimum. */
export function MapCollapseControl({
  collapsed,
  onToggle,
  surface,
  color,
}: MapCollapseControlProps) {
  const { t } = useTranslation();
  return (
    <IconButton
      testID="recording-map-collapse"
      onPress={onToggle}
      accessibilityLabel={t(collapsed ? 'recording.expandMap' : 'recording.collapseMap')}
      accessibilityState={{ expanded: !collapsed }}
      round={iconSize.lg}
      ground={surface}
      ink={color}
      style={styles.mapCollapse}
    >
      <IconButton.Glyph name={collapsed ? 'chevron-down' : 'chevron-up'} />
    </IconButton>
  );
}

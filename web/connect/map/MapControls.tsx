// The control group at the top right of every map page: the base map and the terrain, which every
// map has, with the page's own controls (the Map page's layers, colouring and fit) around them.
// One group, so the three pages place and word it the same way.

import type { ReactNode } from 'react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { isDarkScheme } from '../appearance';
import { Chip, ChipGroup, SegmentedControl } from '../ui';
import { BASES } from './view';
import { baseForScheme, type PageBase } from './style';

/** The base and terrain a page without them in its address keeps for as long as it is open. */
export function useMapStyle() {
  const [base, setBase] = useState<PageBase>(() => baseForScheme(isDarkScheme()));
  const [terrain, setTerrain] = useState(false);
  return { base, setBase, terrain, setTerrain };
}

export function MapControls(props: {
  base: PageBase;
  onBase: (base: PageBase) => void;
  terrain: boolean;
  onTerrain: (terrain: boolean) => void;
  /** The page's own controls above the base map. */
  before?: ReactNode;
  /** The page's own controls below the terrain. */
  after?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div id="map-layers" className="map-float" role="group" aria-label={t('maps.layers')}>
      {props.before}
      <SegmentedControl
        hideLabel
        fill
        label={t('maps.toggleStyle')}
        value={props.base}
        options={BASES.map((choice) => ({
          value: choice,
          label:
            choice === 'satellite'
              ? t('maps.baseSatellite')
              : t(`connectPage.settings.options.${choice}`),
        }))}
        onChange={props.onBase}
      />
      <ChipGroup label={t('maps.terrain3D')}>
        <Chip compact selected={props.terrain} onToggle={() => props.onTerrain(!props.terrain)}>
          {t('maps.terrain3D')}
        </Chip>
      </ChipGroup>
      {props.after}
    </div>
  );
}

/** The Layers chip of a list page: the other list's lines under this one's. */
export function OtherListLayer(props: {
  kind: 'routes' | 'sections';
  on: boolean;
  onToggle: (on: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <ChipGroup label={t('maps.layers')}>
      <Chip compact selected={props.on} onToggle={() => props.onToggle(!props.on)}>
        {props.kind === 'routes' ? t('maps.layerSections') : t('maps.layerRoutes')}
      </Chip>
    </ChipGroup>
  );
}

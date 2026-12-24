// The Layers panel every map carries at its top right: a button that opens headed groups, Show
// for the layers the page draws, Colour by for what colours the lines, Base map and Terrain.
// One component, so every page places and words the group the same way, and each layer has
// one toggle.

import type { ReactNode } from 'react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { isDarkScheme } from '../appearance';
import { Button, Chip, SegmentedControl } from '../ui';
import { BASES } from './view';
import type { TrackKey } from './activityLayers';
import { useRead } from '../useRead';
import { clearMapChoice, keepMapChoice, resolveMapStyle, useKeptMapChoice } from './mapChoice';
import type { PageBase } from './style';

/**
 * The base and terrain a map draws: the choice kept in this browser, else the phone's map style.
 * A change is kept for every map and every visit, and `reset` returns to the phone's.
 */
export function useMapStyle() {
  const kept = useKeptMapChoice();
  const preferences = useRead('settings.preferences', { unused: null });
  const { base, terrain } = resolveMapStyle(kept, preferences.data?.maps, isDarkScheme());
  return {
    base,
    setBase: (next: PageBase) => keepMapChoice({ base: next }),
    terrain,
    setTerrain: (next: boolean) => keepMapChoice({ terrain: next }),
    reset: clearMapChoice,
  };
}

/** One layer of the Show group: its name, the colour it is drawn in, and whether it is on. */
export interface ShowLayer {
  id: string;
  label: string;
  /** A CSS background: the layer's own colour or ramp. */
  swatch: string;
  on: boolean;
  onToggle: (on: boolean) => void;
}

export function MapLayersPanel(props: {
  base: PageBase;
  onBase: (base: PageBase) => void;
  terrain: boolean;
  onTerrain: (terrain: boolean) => void;
  /** The layers the page draws, each toggled once here. */
  show?: readonly ShowLayer[];
  /** What the page colours its lines by: the control that chooses, shown under Colour by. */
  colour?: ReactNode;
  /** The page's own actions below the groups. */
  after?: ReactNode;
  /** What the reset returns the map to; the kept choice is forgotten when a page gives none. */
  onReset?: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const choice = useKeptMapChoice();
  const kept = choice.base !== undefined || choice.terrain !== undefined;
  const group = (name: string, heading: string, body: ReactNode) => (
    <section data-group={name} aria-label={heading} className="map-layers-group">
      <h3 className="map-layers-heading">{heading}</h3>
      {body}
    </section>
  );
  return (
    <div id="map-layers" className="map-float" role="group" aria-label={t('maps.layers')}>
      <Button
        size="sm"
        variant="ghost"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen(!open)}
      >
        {t('maps.layersPanel')}
      </Button>
      <div id={bodyId} hidden={!open} className="map-layers-body">
        {open ? (
          <>
            {props.show && props.show.length > 0
              ? group(
                  'show',
                  t('maps.groupShow'),
                  <div className="map-layers-toggles">
                    {props.show.map((layer) => (
                      <Chip
                        compact
                        key={layer.id}
                        selected={layer.on}
                        onToggle={() => layer.onToggle(!layer.on)}
                      >
                        <span
                          className="map-swatch"
                          style={{ background: layer.swatch }}
                          aria-hidden="true"
                        />
                        {layer.label}
                      </Chip>
                    ))}
                  </div>
                )
              : null}
            {props.colour ? group('colour', t('maps.groupColourBy'), props.colour) : null}
            {group(
              'base',
              t('maps.groupBase'),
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
            )}
            {group(
              'terrain',
              t('maps.groupTerrain'),
              <div className="map-layers-toggles">
                <Chip
                  compact
                  selected={props.terrain}
                  onToggle={() => props.onTerrain(!props.terrain)}
                >
                  {t('maps.terrain3D')}
                </Chip>
              </div>
            )}
            {kept ? (
              <Button size="sm" variant="ghost" onClick={props.onReset ?? clearMapChoice}>
                {t('maps.resetStyle')}
              </Button>
            ) : null}
            {props.after}
          </>
        ) : null}
      </div>
    </div>
  );
}

/** The key of a coloured track: each band in its colour with the values that bound it. */
export function TrackKeyCard(props: { caption: string; trackKey: TrackKey }) {
  if (props.trackKey.items.length === 0) return null;
  return (
    <div id="map-colour-key" className="map-float" role="group" aria-label={props.caption}>
      <p className="map-key-caption">
        {props.caption} ({props.trackKey.unit})
      </p>
      <ul className="map-key-items">
        {props.trackKey.items.map((item) => (
          <li key={item.label}>
            <span className="map-swatch" style={{ background: item.colour }} aria-hidden="true" />
            {item.label}
          </li>
        ))}
      </ul>
    </div>
  );
}

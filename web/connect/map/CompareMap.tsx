// The compare page's map: every compared line, an activity's track or a section, as a line layer
// over the base map, through the shared map pane. The pointer over a line lights that id, as a
// swatch or a chart line does.

import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import type { LatLng } from '../fit';
import type { QueryClient } from '../query';
import { boundsOf, compareMapSpec } from './activityLayers';
import { MapPane } from './MapPane';
import { MapLayersPanel, useMapStyle } from './MapControls';

export function CompareMap(props: {
  queries: QueryClient;
  compare: readonly { id: string; colour: string }[];
  /** Each compared id's track as latitude and longitude, as it was read. */
  tracks: Readonly<Record<string, readonly LatLng[] | undefined>>;
  lit: string | null;
  onLit: (id: string | null) => void;
  /** Where each compared line is read from, for a set of something other than activities. */
  lineUrl?: (id: string) => string;
}) {
  const { t } = useTranslation();
  const { base, setBase, terrain, setTerrain } = useMapStyle();
  const { lineUrl } = props;
  const spec = useMemo(
    () => compareMapSpec(base, props.compare, props.lit, lineUrl),
    [base, props.compare, props.lit, lineUrl]
  );
  const box = boundsOf(
    props.compare.map((entry) =>
      (props.tracks[entry.id] ?? []).map(([lat, lng]): [number, number] => [lng, lat])
    )
  );
  const key = props.compare.map((entry) => entry.id).join('\n');
  const camera = useMemo(
    () =>
      box ? { bounds: [box[0][0], box[0][1], box[1][0], box[1][1]] as maplibregl.Bounds } : {},
    // The box is rebuilt on every render; its content changes with the tracks read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, box?.[0][0], box?.[0][1], box?.[1][0], box?.[1][1]]
  );
  return (
    <MapPane
      label={t('connectPage.compare.map')}
      base={base}
      terrain={terrain}
      spec={spec}
      camera={camera}
      queries={props.queries}
      onMove={(found) => {
        const id = found?.layerId.startsWith('compare-')
          ? found.layerId.slice('compare-'.length)
          : null;
        if (id !== props.lit) props.onLit(id);
      }}
    >
      <MapLayersPanel base={base} onBase={setBase} terrain={terrain} onTerrain={setTerrain} />
    </MapPane>
  );
}

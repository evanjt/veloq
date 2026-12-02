// The routes and sections pages' map slot: the list's lines, or one route or
// section drawn from the engine's own reads. The page owns the hovered row; the
// map reports the line under the pointer and lights the line of the hovered row.

import { useEffect, useMemo, useState } from 'react';

import { useTranslation } from 'react-i18next';

import { MapPane, type MapHandle } from './MapPane';
import type { BoundsEditor } from './SectionMap';
import { boundsOf } from './activityLayers';
import { boundsEditorSpec } from './sectionLayers';
import type { Handle } from '../sectionBounds';
import type { QueryClient } from '../query';
import {
  boundsOfGeoText,
  type PickedAttempt,
  listSpec,
  otherLineOpens,
  routeDetailSpec,
  rowOfFeature,
  sectionDetailSpec,
} from './routeLayers';
import { isDarkScheme } from '../appearance';
import { baseForScheme, type PageBase } from './style';

export type RoutesMapTarget =
  { kind: 'routes' | 'sections' } | { kind: 'route' | 'section'; id: string };

/** The method and ask whose text the camera fits to. */
function fitRead(target: RoutesMapTarget, focused: string | null): [string, object] {
  if (focused) {
    return target.kind === 'routes'
      ? ['geo.route', { groupId: focused }]
      : ['geo.section', { sectionId: focused, maxPoints: 0 }];
  }
  switch (target.kind) {
    case 'routes':
      return ['geo.routeLines', {}];
    case 'sections':
      return ['geo.sections', {}];
    case 'route':
      return ['geo.route', { groupId: target.id }];
    default:
      return ['geo.sectionPasses', { sectionId: target.id }];
  }
}

/** The layers the target draws, before any bounds editor is laid over them. */
function drawnSpec(
  base: PageBase,
  target: RoutesMapTarget,
  props: {
    askedTracks: readonly string[];
    hoveredRow: string | null;
    selected: readonly string[];
    withOther?: boolean;
    picked?: PickedAttempt | null;
    brushed?: readonly string[];
  }
) {
  switch (target.kind) {
    case 'routes':
    case 'sections':
      return listSpec(base, target.kind, 0, props.hoveredRow !== null, props.withOther ?? false);
    case 'route':
      return routeDetailSpec(
        base,
        target.id,
        props.askedTracks,
        props.hoveredRow,
        props.picked ?? null,
        props.selected,
        props.brushed ?? []
      );
    default:
      return sectionDetailSpec(base, target.id, props.hoveredRow, props.selected);
  }
}

/** The selection cards over the map, which a fit to a picked line keeps clear of. */
const cardsOver = () => Array.from(document.querySelectorAll('.selection-card'));

export function RoutesMap(props: {
  queries: QueryClient;
  target: RoutesMapTarget;
  /** The row the pointer is on in the page's table. */
  hoveredRow: string | null;
  /** Told the row of the line under the pointer. */
  onHoverRow: (id: string | null) => void;
  /** Attempts whose full tracks have been asked for, and the one shown. */
  askedTracks: readonly string[];
  /** The selected passes or attempts, in selection order; two or more are drawn in their compare colours. */
  selected: readonly string[];
  /** On a route, the attempt drawn in its side's colour; its track is among `askedTracks`. */
  picked?: PickedAttempt | null;
  /** On a route, the attempts a brush on the chart covers, drawn in full beside the others. */
  brushed?: readonly string[];
  /** A list line was clicked: open its detail. */
  onOpen: (id: string) => void;
  /** Draw the other list's lines beneath this one's. */
  withOther?: boolean;
  /** A line of the other list was clicked: open it on its own page. */
  onOpenOther?: (id: string) => void;
  /** A pass line was clicked: select its row. */
  onPickPass: (id: string) => void;
  /** Present while the open section's ends are being edited. */
  editor?: BoundsEditor | null;
  /** On a list page, the picked line: the camera frames it, and the other lines are dimmed. */
  focused?: string | null;
  /** The base map and terrain the page chose; without them the map follows the colour scheme. */
  base?: PageBase;
  terrain?: boolean;
}) {
  const { t } = useTranslation();
  const { queries, target } = props;
  const [schemeBase] = useState<PageBase>(() => baseForScheme(isDarkScheme()));
  const base = props.base ?? schemeBase;
  const lists = target.kind === 'routes' || target.kind === 'sections';
  const focused = lists ? (props.focused ?? null) : null;
  const key =
    target.kind + ('id' in target ? `:${target.id}` : '') + (focused ? `@${focused}` : '');
  const [fit, setFit] = useState<{ key: string; bounds: maplibregl.Bounds } | null>(null);

  useEffect(() => {
    let current = true;
    const [method, params] = fitRead(target, focused);
    queries.fetch(method, params).then(
      (answer) => {
        const text = (answer as { text?: unknown } | null)?.text;
        const box = typeof text === 'string' ? boundsOfGeoText(text) : null;
        if (current && box) setFit({ key, bounds: box });
      },
      () => undefined
    );
    return () => {
      current = false;
    };
    // `target` is rebuilt each render; the key says what it names.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queries, key]);

  // A picked line is lit when the pointer is on no other row.
  const lit = props.hoveredRow ?? focused;
  const selectedKey = props.selected.join('\n');
  const brushedKey = (props.brushed ?? []).join('\n');
  const pickedKey = props.picked ? `${props.picked.id}:${props.picked.side}` : '';
  const editorView = props.editor?.view ?? null;
  const spec = useMemo(
    () => {
      const drawn = drawnSpec(base, target, { ...props, hoveredRow: lit });
      return editorView && target.kind === 'section'
        ? boundsEditorSpec(drawn, editorView, base)
        : drawn;
    },
    // `target`, `selected` and `picked` are rebuilt each render; their keys say what they hold.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      base,
      key,
      props.withOther,
      props.askedTracks,
      lit,
      selectedKey,
      pickedKey,
      brushedKey,
      editorView,
    ]
  );
  const editor = target.kind === 'section' ? (props.editor ?? null) : null;
  const handles: MapHandle[] = editor
    ? (['start', 'end'] as const).flatMap((handle) => {
        const at = editor.view.path[editor.view.span[handle]];
        return at ? [{ id: handle, at, label: editor.labels[handle] }] : [];
      })
    : [];
  // The camera frames what the ends can reach while they are edited.
  const windowKey = editorView ? `${editorView.window.start}:${editorView.window.end}` : '';
  const framed = useMemo(() => {
    if (!editorView) return null;
    const box = boundsOf([
      editorView.path.slice(editorView.window.start, editorView.window.end + 1),
    ]);
    return box ? ([box[0][0], box[0][1], box[1][0], box[1][1]] as maplibregl.Bounds) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [windowKey, editorView?.path]);

  return (
    <MapPane
      label={t('connectPage.screens.map')}
      base={base}
      terrain={props.terrain ?? false}
      spec={spec}
      camera={framed ? { bounds: framed } : fit?.key === key ? { bounds: fit.bounds } : {}}
      queries={queries}
      highlightedIds={lists && lit ? [lit] : []}
      {...(focused ? { overlays: cardsOver } : {})}
      handles={handles}
      onHandleMove={(handle, at) => editor?.onMove(handle as Handle, at)}
      onHandleStep={(handle, delta) => editor?.onStep(handle as Handle, delta)}
      onHover={(id) => {
        if (target.kind === 'section') props.onHoverRow(id);
      }}
      onMove={(found) => {
        if (target.kind === 'section') props.onHoverRow(rowOfFeature(found));
        else if (lists) props.onHoverRow(found && !otherLineOpens(found) ? found.id : null);
      }}
      onClick={(feature) => {
        const opened = otherLineOpens(feature);
        if (opened) {
          props.onOpenOther?.(opened);
          return;
        }
        const id = rowOfFeature(feature);
        if (!id) return;
        if (target.kind === 'routes' || target.kind === 'sections') props.onOpen(id);
        else if (target.kind === 'section' || target.kind === 'route') props.onPickPass(id);
      }}
    />
  );
}

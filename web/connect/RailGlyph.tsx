// The sidebar's glyphs: one 24-unit outline per screen, drawn as inline SVG in the
// current text colour so the page's content-security policy needs no font. A
// selected entry fills its shape, as the phone's tab bar does.

export type RailIcon =
  | 'calendar'
  | 'explore'
  | 'exercises'
  | 'curves'
  | 'feed'
  | 'fitness'
  | 'insights'
  | 'periods'
  | 'library'
  | 'map'
  | 'recordings'
  | 'routes'
  | 'sections'
  | 'settings'
  | 'strength'
  | 'volume'
  | 'workouts'
  | 'zones';

const SHAPES: Record<RailIcon, string[]> = {
  explore: ['M4 4v16h16', 'M9 15h.01', 'M12 11h.01', 'M15 13h.01', 'M18 7h.01'],
  curves: ['M4 4v16h16', 'M6 8c4 0 6 3 8 6s3 3 6 3', 'M6 13c3 0 5 2 7 4'],
  volume: ['M4 20h16', 'M6 20v-6', 'M11 20V8', 'M16 20v-9'],
  zones: ['M4 4v16h16', 'M8 16v-3', 'M12 16V9', 'M16 16v-6'],
  feed: ['M4 11 12 4l8 7v9h-5v-6H9v6H4z'],
  calendar: ['M4 6h16v14H4z', 'M4 10h16', 'M8 3v5', 'M16 3v5'],
  periods: ['M4 5h7v14H4z', 'M13 5h7v14h-7z', 'M7 9h1', 'M16 9h1'],
  fitness: ['M4 4h16v16H4z', 'M8 16v-5', 'M12 16V8', 'M16 16v-3'],
  insights: [
    'M9 18h6',
    'M10 21h4',
    'M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z',
  ],
  library: ['M5 4v16', 'M10 4v16', 'M15.5 5.5l4 14', 'M3 20h18'],
  map: ['M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z', 'M9 4v14', 'M15 6v14'],
  routes: [
    'M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
    'M18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
    'M8 17h6a3 3 0 0 0 0-6h-4a3 3 0 0 1 0-6h6',
  ],
  exercises: [
    'M5 4h14v16H5z',
    'M9 8h6',
    'M9 12h6',
    'M9 16h6',
    'M7 8h.01',
    'M7 12h.01',
    'M7 16h.01',
  ],
  strength: ['M3 10v4', 'M6 7v10', 'M18 7v10', 'M21 10v4', 'M6 12h12'],
  workouts: ['M5 4h14v16H5z', 'M9 9h6', 'M9 13h6', 'M9 17h3'],
  recordings: ['M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z'],
  sections: ['M4 12h4', 'M16 12h4', 'M8 12h8', 'M8 8v8', 'M16 8v8'],
  settings: [
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    'M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1',
  ],
};

export function RailGlyph({ icon, selected }: { icon: RailIcon; selected: boolean }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      width="20"
      height="20"
      aria-hidden="true"
      focusable="false"
      fill={selected && (icon === 'feed' || icon === 'map') ? 'currentColor' : 'none'}
      stroke="currentColor"
      style={{
        fillOpacity: 'var(--opacity-glyph-fill)',
        strokeWidth: selected ? 'var(--stroke-2)' : 'var(--stroke-icon)',
      }}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {SHAPES[icon].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

// The one place that makes a map, and so the one that knows whether this browser can draw one. The
// renderer needs WebGL 2 and throws from its constructor without it.

let undrawable = false;

/** False once a map could not be made for lack of WebGL 2. */
export function canDrawMaps(): boolean {
  return !undrawable;
}

/**
 * The map, or null where this browser cannot draw one. A constructor that throws with WebGL 2
 * present is a fault of the page, and is thrown on.
 */
export function createMap(
  options: maplibregl.MapOptions & { container: HTMLElement }
): maplibregl.Map | null {
  if (undrawable) return null;
  try {
    return new maplibregl.Map(options);
  } catch (error) {
    if (document.createElement('canvas').getContext('webgl2')) throw error;
    undrawable = true;
    // The renderer adds its own elements before it asks for the context.
    options.container.replaceChildren();
    return null;
  }
}

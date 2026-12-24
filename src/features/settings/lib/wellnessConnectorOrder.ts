import { settings, type FfiWellnessConnectors } from 'veloqrs';

/** The connector order the engine holds, or null where it answers nothing. */
export function readWellnessConnectors(): FfiWellnessConnectors | null {
  try {
    return settings.wellnessConnectors() ?? null;
  } catch {
    // empty-on-error: an unreadable order leaves the connectors in their default order.
    return null;
  }
}

/**
 * An order decides between connectors, so it means nothing with fewer than two.
 * Shown to a library with one source, it is a control about several sources.
 */
export function connectorOrderShown(
  held: FfiWellnessConnectors | null
): held is FfiWellnessConnectors {
  return held !== null && held.order.length >= 2;
}

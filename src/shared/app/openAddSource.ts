import { navigateTo } from './navigation';

/**
 * Opens the add-a-source sheet over the current screen, the one place a source is
 * connected. Every row and card that offers to connect one calls this.
 */
export function openAddSource(): void {
  navigateTo('/sheets/add-source');
}

/**
 * SlotControl - a map control that shows a component's slot (#177)
 *
 * `<.legend>` shows the HTML LiveView renders for it in a control on the
 * map, the way `<.popup>` shows its slot in its popup: the control's
 * container holds the slot's body (core/slot-content.ts), and the slot moves
 * into the body while the container is in the page, and back home when the
 * container leaves it (the control is removed, or the map with it). The
 * component's hook brings the slot home for each LiveView patch
 * (`SlotContent.hold`, in `beforeUpdate`) and shows it again after
 * (`release`, in `updated`), which keeps the focus inside it through the
 * patch: what a control with buttons needs, and what `ContentControl`
 * (core/content-control.ts), whose content LiveView takes home in the
 * middle of a patch, does not do.
 *
 * The container is a `maplibregl-ctrl`, which MapLibre's stylesheet places
 * in its corner. The legend's is not a `maplibregl-ctrl-group`, whose rules
 * size every button in it as a 29-pixel icon: the slot styles itself. The
 * layer switcher's is, for its one button (`classes`).
 */

import type { IControl } from 'maplibre-gl';

import type { SlotContent } from './slot-content';

export class SlotControl implements IControl {
  /** The control's container, while it is on a map. */
  private container?: HTMLElement;

  /**
   * @param content the slot, and where it is shown
   * @param classes class names for the container, besides `maplibregl-ctrl`
   */
  constructor(
    private readonly content: SlotContent,
    private readonly classes: readonly string[] = []
  ) {}

  onAdd(): HTMLElement {
    const container = document.createElement('div');
    container.className = 'maplibregl-ctrl';
    container.classList.add(...this.classes);
    container.appendChild(this.content.body);
    this.container = container;
    return container;
  }

  onRemove(): void {
    // The body leaves the page with the container, and the slot goes home.
    this.container?.remove();
    this.container = undefined;
  }

  getDefaultPosition(): 'top-right' {
    return 'top-right';
  }
}

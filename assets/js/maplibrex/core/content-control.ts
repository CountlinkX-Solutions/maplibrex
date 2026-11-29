/**
 * ContentControl - a map control that shows a component's own elements
 *
 * `<.control>` and `<.control_group>` show their slot, `<.control_button>`
 * its button, in a MapLibre control: the element the component rendered
 * inside its hidden element (its "home") moves into the control's container
 * on the map, where the user sees it, and LiveView keeps patching it.
 *
 * LiveView's patch finds an element by id anywhere in the view, even inside
 * the map's `phx-update="ignore"` element, and puts it back where the server
 * rendered it: home. The hook then shows it in the control again
 * (`attach`). When the control leaves the map (the component goes, or the
 * map is removed first), the element goes home too, hidden there, still
 * patched, and shown again on the next map.
 */

import type { IControl } from 'maplibre-gl';

/**
 * The child of the component's element `el` with id `id`: where the component
 * renders it, and where LiveView patches it back.
 */
export function renderedChild(el: HTMLElement, id: string): HTMLElement | undefined {
  return Array.from(el.children).find((child): child is HTMLElement => child instanceof HTMLElement && child.id === id);
}

/** The class names in `className`, a class attribute. */
export function classNames(className: string | undefined | null): string[] {
  return (className ?? '').split(/\s+/).filter(Boolean);
}

export class ContentControl implements IControl {
  /** The control's container, while it is on a map. */
  private container?: HTMLElement;
  /** The class names this control added to its container, besides MapLibre's. */
  private classes: string[];

  /**
   * @param content the element to show
   * @param home the component's element, where `content` stays while the control is not on a map
   * @param classes class names for the container, besides MapLibre's
   */
  constructor(
    private content: HTMLElement,
    private readonly home: HTMLElement,
    classes: string[] = []
  ) {
    this.classes = classes;
  }

  onAdd(): HTMLElement {
    const container = document.createElement('div');
    container.className = 'maplibregl-ctrl maplibregl-ctrl-group';
    container.classList.add(...this.classes);
    container.appendChild(this.content);
    this.container = container;
    return container;
  }

  onRemove(): void {
    this.container?.remove();
    this.container = undefined;
    this.home.appendChild(this.content);
  }

  getDefaultPosition(): 'top-right' {
    return 'top-right';
  }

  /** The element shown. */
  get shown(): HTMLElement {
    return this.content;
  }

  /** Shows `content` in the control, in place of the current content. */
  attach(content: HTMLElement): void {
    this.content = content;
    this.container?.replaceChildren(content);
  }

  /** Replace the class names this control added to its container with `classes`. */
  setClasses(classes: string[]): void {
    const container = this.container;
    if (container) {
      container.classList.remove(...this.classes.filter((name) => !classes.includes(name)));
      container.classList.add(...classes);
    }
    this.classes = classes;
  }
}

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
 *
 * The focus through a patch (#212). Moved home by LiveView in the middle of
 * its patch, a focused element inside lost the focus to the page, and
 * LiveView gives it back only to selects and text inputs. So the hook
 * brings the element home itself, before LiveView compares it (`hold`, in
 * `beforeUpdate`), noting the focus inside it and, in a text field, the
 * text selected, and `attach` gives them back once it shows the element
 * again. Both moves keep the focus where the browser can (`moveBefore`,
 * core/slot-content.ts; Chromium and Firefox have it), so there it is never
 * lost. Without `moveBefore`, the element loses the focus for the length of
 * each patch: `focus` and `focusin` fire again after it (and `blur` and
 * `focusout` before it, in Chromium), so a `phx-focus` or `phx-blur` binding
 * on it pushes again. A selection of the page's text inside the element
 * (not in a field) is not kept: the browsers drop it, `moveBefore` too. The
 * element stays the control container's own child, as MapLibre's rules and
 * `maplibrex.css` select it: a popup's way (core/slot-control.ts) would put
 * an element in between.
 */

import type { IControl } from 'maplibre-gl';

import { type Focus, focusOf, move, restoreFocus } from './slot-content';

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
  /** Set from `hold()` to `attach()`: the element is home for LiveView's patch. */
  private holding = false;
  /** The focus inside the element when it was brought home, to give back. */
  private focus?: Focus;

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

  /**
   * Bring the element home for a LiveView patch of the component's element
   * (`beforeUpdate`), noting the focus inside it; `attach` shows it again.
   */
  hold(): void {
    const container = this.container;
    const content = this.content;
    if (!container || content.parentNode !== container) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && content.contains(active)) this.focus = focusOf(active);
    this.holding = true;
    move(this.home, content, null);
    // A patch runs at once; this shows the element again should `updated` never come.
    queueMicrotask(() => {
      if (this.holding) this.attach(this.content);
    });
  }

  /**
   * Shows `content` in the control, in place of the current content, with
   * the focus `hold` noted inside it, if it is still there.
   */
  attach(content: HTMLElement): void {
    this.holding = false;
    this.content = content;
    const focus = this.focus;
    this.focus = undefined;
    const container = this.container;
    if (!container) return;
    for (const child of Array.from(container.childNodes)) {
      if (child !== content) child.remove();
    }
    if (content.parentNode !== container) move(container, content, null);
    if (focus && content.contains(focus.el)) restoreFocus(focus);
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

/**
 * Slot content - a component's slot, shown where MapLibre puts it (#66, #122)
 *
 * A `<.popup>` shows its slot in its MapLibre popup, and a `<.marker>` with
 * a slot shows it as the marker. Both show the elements LiveView rendered in
 * the component's slot, not a copy of their HTML, so each exists once in the
 * document: ids are unique, and `phx-click`, forms, labels, `phx-hook`
 * elements and `JS` commands inside work. The slot element (the component's
 * `[data-popup-content]` or `[data-marker-content]` child) is moved into what
 * MapLibre shows while that is on the page, and back into the component's
 * element (its "home") otherwise.
 *
 * LiveView patches the slot where it rendered it, so it must be at home for
 * every patch of the component's element. LiveView calls the hook's
 * `beforeUpdate()` while morphdom visits that element, before it compares
 * the element's children, and `updated()` once the patch is done: `hold()`
 * brings the slot home in the first, `release()` shows it again in the
 * second. (morphdom indexes by id the children of an element whose update
 * LiveView lets through, after `beforeUpdate`, so a patch of a LiveComponent
 * holding the component finds the slot's elements too.) A patch that leaves
 * the component's element alone (LiveView's skip of unchanged components)
 * leaves the slot where it is.
 *
 * Two custom elements, named by the component (`SlotElements`), tell where
 * the slot is to be, as soon as the DOM changes, through their connected and
 * disconnected callbacks, which run before the DOM call that moved them
 * returns:
 * - the body (`<maplibrex-popup-body>`, `<maplibrex-marker-body>`) is what
 *   is given to MapLibre: a popup's content (`setDOMContent`), which MapLibre
 *   puts in the document when the popup is on the map with a position and
 *   takes out when the popup closes; or what is inside a marker's element,
 *   which MapLibre puts in the map while the marker is on it and takes out
 *   when the marker is removed. It is also taken out with the map's element,
 *   by LiveView, before the map is removed: the slot then goes home at once,
 *   before LiveView goes through what it removed, so the hooks inside live
 *   on.
 * - the placeholder (`<maplibrex-popup-placeholder>`,
 *   `<maplibrex-marker-placeholder>`) takes the slot's place at home while
 *   it is away. When LiveView removes the component's element, the slot
 *   comes back into it at once, and LiveView discards it with the element:
 *   the hooks inside are destroyed.
 * Both have `display: contents`, as does the slot element, so what MapLibre
 * shows lays out the slot's children as its own.
 *
 * A focused element in the slot keeps its focus through the round trip of
 * a patch, and a focused text field the text selected in it: kept by
 * `moveBefore`, given back after the patch where the browser has none. A
 * selection of the page's text inside the slot (not in a field) is not
 * kept: Chromium and Firefox drop it, `moveBefore` too.
 */

/** The names of the two custom elements of a component's slot (see above). */
export interface SlotElements {
  body: string;
  placeholder: string;
}

/** An element that says when it is put in or taken out of a document. */
interface Watched extends HTMLElement {
  moved?: () => void;
}

function defineElements({ body, placeholder }: SlotElements): void {
  if (typeof customElements === 'undefined') return;
  // One class per name: a constructor can be defined once. Another copy of
  // the library may have defined them already; its elements call `moved` too.
  for (const name of [body, placeholder]) {
    if (customElements.get(name)) continue;
    customElements.define(
      name,
      class extends HTMLElement {
        moved?: () => void;
        connectedCallback() {
          this.moved?.();
        }
        disconnectedCallback() {
          this.moved?.();
        }
      }
    );
  }
}

/**
 * Move `node` into `parent`, before `before`, keeping its state where the
 * browser can (`moveBefore`: the focus, a playing video, an iframe's page;
 * not a selection of the page's text, which Chromium and Firefox drop even
 * then). `insertBefore` otherwise.
 */
export function move(parent: Node, node: Node, before: Node | null): void {
  const moveBefore = (parent as Node & { moveBefore?: (node: Node, child: Node | null) => void }).moveBefore;
  if (typeof moveBefore === 'function' && parent.isConnected && node.isConnected) {
    try {
      moveBefore.call(parent, node, before);
      return;
    } catch {
      // Not possible here (another document, say): move it the usual way.
    }
  }
  parent.insertBefore(node, before);
}

/** A focused element, with the text selected in it when it is a text field. */
export interface Focus {
  el: HTMLElement;
  start?: number | null;
  end?: number | null;
  direction?: 'forward' | 'backward' | 'none' | null;
}

/** `el`, focused, with the text selected in it when it is a text field. */
export function focusOf(el: HTMLElement): Focus {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    try {
      return { el, start: el.selectionStart, end: el.selectionEnd, direction: el.selectionDirection };
    } catch {
      // An input type without a selection.
    }
  }
  return { el };
}

/** Give `focus` back: the focus, and the selection it had. */
export function restoreFocus({ el, start, end, direction }: Focus): void {
  if (document.activeElement !== el) el.focus({ preventScroll: true });
  if (start == null || end == null) return;
  try {
    (el as HTMLInputElement).setSelectionRange(start, end, direction ?? undefined);
  } catch {
    // An input type without a selection.
  }
}

export class SlotContent {
  /** What MapLibre is given to show; the slot is in it while shown. */
  readonly body: HTMLElement;
  private readonly placeholder: HTMLElement;
  /** Set from `hold()` to `release()`: the slot stays home for LiveView's patch. */
  private holding = false;
  /** Set while this moves the slot itself, so that the elements' callbacks wait. */
  private moving = false;
  private disposed = false;
  private focus?: Focus;

  /**
   * @param home the component's element, which LiveView patches
   * @param slot its slot element, what MapLibre shows
   * @param elements the names of the body and placeholder elements
   */
  constructor(
    private readonly home: HTMLElement,
    readonly slot: HTMLElement,
    elements: SlotElements
  ) {
    defineElements(elements);
    this.body = document.createElement(elements.body);
    this.body.style.display = 'contents';
    this.placeholder = document.createElement(elements.placeholder);
    this.placeholder.style.display = 'contents';
    (this.body as Watched).moved = () => this.place();
    (this.placeholder as Watched).moved = () => this.place();
  }

  /** Whether the slot is in the body, shown by MapLibre or ready to be. */
  get shown(): boolean {
    return this.slot.parentNode === this.body;
  }

  /**
   * Put the slot where it is to be: in the body while the body is in the
   * document and so is the component's element, and not during a patch;
   * at home otherwise. A slot LiveView moved elsewhere is left there.
   */
  place(): void {
    if (this.moving || this.disposed) return;
    const show = !this.holding && this.body.isConnected && this.home.isConnected;
    if (show && this.slot.parentNode === this.home) {
      this.moveAway();
    } else if (!show && this.shown) {
      this.moveHome();
    }
  }

  /** Bring the slot home for a LiveView patch of the component's element (`beforeUpdate`). */
  hold(): void {
    const active = document.activeElement;
    if (this.shown && active instanceof HTMLElement && this.slot.contains(active)) this.focus = focusOf(active);
    this.holding = true;
    this.place();
    // A patch runs at once; this lets the slot go back should `updated` never come.
    queueMicrotask(() => {
      if (this.holding) this.release();
    });
  }

  /** Show the slot again once the patch is done (`updated`). */
  release(): void {
    this.holding = false;
    this.place();
    const focus = this.focus;
    this.focus = undefined;
    if (focus && this.shown && this.slot.contains(focus.el)) restoreFocus(focus);
  }

  /** Bring the slot home for good: the hook is going. */
  dispose(): void {
    this.holding = false;
    if (this.shown) this.moveHome();
    this.disposed = true;
    (this.body as Watched).moved = undefined;
    (this.placeholder as Watched).moved = undefined;
    this.placeholder.remove();
  }

  private moveAway(): void {
    this.moving = true;
    try {
      this.home.insertBefore(this.placeholder, this.slot);
      move(this.body, this.slot, null);
    } finally {
      this.moving = false;
    }
  }

  private moveHome(): void {
    this.moving = true;
    try {
      if (this.placeholder.parentNode === this.home) {
        move(this.home, this.slot, this.placeholder);
        this.placeholder.remove();
      } else {
        move(this.home, this.slot, null);
      }
    } finally {
      this.moving = false;
    }
  }
}

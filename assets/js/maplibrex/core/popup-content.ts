/**
 * Popup content - a `<.popup>`'s slot, shown in its MapLibre popup (#66)
 *
 * The popup shows the elements LiveView rendered in the component's slot,
 * not a copy of their HTML, so each exists once in the document: ids are
 * unique, and `phx-click`, forms, labels, `phx-hook` elements and `JS`
 * commands inside work. The slot element (`[data-popup-content]`) is moved
 * into the MapLibre popup while the popup is on the page, and back into the
 * component's element (its "home") otherwise.
 *
 * LiveView patches the slot where it rendered it, so it must be at home for
 * every patch of the component's element. LiveView calls the hook's
 * `beforeUpdate()` while morphdom visits that element, before it compares
 * the element's children, and `updated()` once the patch is done: `hold()`
 * brings the slot home in the first, `release()` shows it again in the
 * second. (morphdom indexes by id the children of an element whose update
 * LiveView lets through, after `beforeUpdate`, so a patch of a LiveComponent
 * holding the popup finds the slot's elements too.) A patch that leaves the
 * component's element alone (LiveView's skip of unchanged components) leaves
 * the slot where it is.
 *
 * Two custom elements tell where the slot is to be, as soon as the DOM
 * changes, through their connected and disconnected callbacks, which run
 * before the DOM call that moved them returns:
 * - `<maplibrex-popup-body>` is the content given to MapLibre
 *   (`setDOMContent`). MapLibre puts it in the document when the popup is on
 *   the map with a position, and takes it out when the popup closes. It is
 *   also taken out with the map's element, by LiveView, before the map is
 *   removed: the slot then goes home at once, before LiveView goes through
 *   what it removed, so the hooks inside live on.
 * - `<maplibrex-popup-placeholder>` takes the slot's place at home while it
 *   is away. When LiveView removes the component's element, the slot comes
 *   back into it at once, and LiveView discards it with the element: the
 *   hooks inside are destroyed.
 * Both have `display: contents`, as does the slot element, so the popup lays
 * out the slot's children as its own.
 *
 * A focused element in the slot keeps its focus and text selection through
 * the round trip of a patch.
 */

const BODY = 'maplibrex-popup-body';
const PLACEHOLDER = 'maplibrex-popup-placeholder';

/** An element that says when it is put in or taken out of a document. */
interface Watched extends HTMLElement {
  moved?: () => void;
}

function defineElements(): void {
  if (typeof customElements === 'undefined') return;
  // One class per name: a constructor can be defined once. Another copy of
  // the library may have defined them already; its elements call `moved` too.
  for (const name of [BODY, PLACEHOLDER]) {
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
 * browser can (`moveBefore`: focus, selection, a playing video, an iframe's
 * page). `insertBefore` otherwise.
 */
function move(parent: Node, node: Node, before: Node | null): void {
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

interface Focus {
  el: HTMLElement;
  start?: number | null;
  end?: number | null;
  direction?: 'forward' | 'backward' | 'none' | null;
}

function focusOf(el: HTMLElement): Focus {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    try {
      return { el, start: el.selectionStart, end: el.selectionEnd, direction: el.selectionDirection };
    } catch {
      // An input type without a selection.
    }
  }
  return { el };
}

function restoreFocus({ el, start, end, direction }: Focus): void {
  if (document.activeElement !== el) el.focus({ preventScroll: true });
  if (start == null || end == null) return;
  try {
    (el as HTMLInputElement).setSelectionRange(start, end, direction ?? undefined);
  } catch {
    // An input type without a selection.
  }
}

export class PopupContent {
  /** What MapLibre is given as the popup's content; the slot is in it while shown. */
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
   * @param slot its `[data-popup-content]` child, what the popup shows
   */
  constructor(
    private readonly home: HTMLElement,
    readonly slot: HTMLElement
  ) {
    defineElements();
    this.body = document.createElement(BODY);
    this.body.style.display = 'contents';
    this.placeholder = document.createElement(PLACEHOLDER);
    this.placeholder.style.display = 'contents';
    (this.body as Watched).moved = () => this.place();
    (this.placeholder as Watched).moved = () => this.place();
  }

  /** Whether the slot is in the popup. */
  get shown(): boolean {
    return this.slot.parentNode === this.body;
  }

  /**
   * Put the slot where it is to be: in the popup while the popup is in the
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

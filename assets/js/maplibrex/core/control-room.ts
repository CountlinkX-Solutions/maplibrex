/**
 * Control room - the controls of a map share its height (#177, #206)
 *
 * A control in a corner of the map grows away from it: down from a top
 * corner, up from a bottom one. MapLibre's corners do not stop it at the
 * edge of the map, whose element clips what passes it (`overflow: hidden`),
 * nor at the controls of the other corner of the same side: a long legend
 * pushed the layer switcher's button under it out of the map, and a tall
 * legend in a bottom corner covered the controls of the top corner above it.
 *
 * The rule. The controls of the two corners of one side of the map
 * (top-left and bottom-left; top-right and bottom-right) share its height,
 * and nothing in them is pushed out of it. The controls of fixed size
 * (MapLibre's own, buttons, the switcher's button, a legend's title) keep
 * their size. The parts that can scroll, a legend's list and a switcher's
 * open panel (`RoomPart`), take what is left, less MapLibre's 10px between
 * the two corners' controls (or the edge), each down to its minimum, and
 * scroll inside.
 *
 * How the room is shared. On each side, what the two corners hold is
 * measured on the screen: from the top of the map's element to the bottom
 * of the top corner, and from the top of the bottom corner to the map's
 * bottom (a corner's box holds its controls with their margins, MapLibre's
 * 10px included). Less what the scrolling parts take now, that is the fixed
 * height; the rest is shared between the scrolling parts of that side,
 * evenly: a part whose content needs less than its share takes what it
 * needs, and gives the rest to the others, in turn, the smallest first.
 * Room to spare once every part has what it needs is shared evenly too, so
 * that content that grows before the next measure has it. A part never
 * gets less than its minimum, even when the fixed controls leave less.
 *
 * When. The parts are measured, all of them on a map at once, when one of
 * them asks (after a LiveView patch, as the switcher's panel opens or a
 * legend collapses), when the map resizes, and on the next frame after a
 * corner of the map changes size (a `ResizeObserver` on the four corners,
 * where the browser has one: on the next frame, so that a measure does not
 * change sizes inside the observer's own notification). Nothing is bounded
 * while the map's element has no height (not laid out, as in a tab not
 * shown).
 *
 * Width. A part may also bound the width of its control (`widthBox`): no
 * wider than the map leaves beside the controls of the other side next to
 * it (those whose height overlaps its own), less MapLibre's 10px at each
 * edge and between them, at least `minWidth`; given to its stylesheet as a
 * custom property (`widthProperty`), which takes the smaller of it and its
 * own width. A control whose part is a popover (`popover`), the open panel
 * of a layer switcher, which maplibrex.css draws above the other controls,
 * is left out of that while it is shown.
 *
 * `reveal` scrolls a part the least that shows an element of it, as the
 * browser does for a focused element inside a scroller, here done for the
 * row of an entry focused from the keyboard.
 */

import type { Map } from 'maplibre-gl';

/** The space MapLibre leaves between a control and the edge of the map, or the next control, in pixels. */
export const MAP_MARGIN = 10;

/** A part of a control that can scroll, whose height the room bounds. */
export interface RoomPart {
  /** The control's element on the map, in its corner. */
  readonly control: HTMLElement;
  /** The element that scrolls, given a `max-height`; none while it is not shown (collapsed, closed). */
  scroller(): HTMLElement | undefined;
  /** The least height it is given, in pixels. */
  readonly min: number;
  /** The element whose width the room bounds, if any, through `widthProperty`. */
  widthBox?(): HTMLElement | undefined;
  /** The custom property its stylesheet reads the width from, such as `--maplibrex-legend-room`. */
  readonly widthProperty?: string;
  /** The least width it is given, in pixels. */
  readonly minWidth?: number;
  /** Whether the scroller is drawn above the other controls while it is shown: see the module comment. */
  readonly popover?: boolean;
}

/** What a part does with the room of its map. */
export interface RoomShare {
  /** Measure every part of the map now. */
  measure(): void;
  /** Leave the room. */
  stop(): void;
}

const SIDES = ['left', 'right'] as const;
const CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;

/** The room of each map, while a part shares it. */
const rooms = new WeakMap<Map, MapRoom>();

/** Share the height of `map` with the other parts of its controls; see the module comment. */
export function shareRoom(map: Map, part: RoomPart): RoomShare {
  let room = rooms.get(map);
  if (!room) {
    room = new MapRoom(map);
    rooms.set(map, room);
  }
  const shared = room;
  shared.add(part);
  return {
    measure: () => shared.measure(),
    stop: () => {
      if (shared.remove(part)) rooms.delete(map);
    }
  };
}

/**
 * What each of the parts gets from `budget`: an even share, a part that
 * needs less (`natural`) taking that and leaving the rest to the others,
 * the smallest first; then the room to spare, evenly. Not rounded.
 */
export function share(natural: readonly number[], budget: number): number[] {
  const given = natural.map(() => 0);
  let left = budget;
  const open = natural.map((_, index) => index).sort((a, b) => natural[a] - natural[b]);
  while (open.length > 0) {
    const even = left / open.length;
    const smallest = open[0];
    if (natural[smallest] > even) {
      for (const index of open) given[index] = even;
      return given;
    }
    given[smallest] = natural[smallest];
    left -= natural[smallest];
    open.shift();
  }
  // Everyone has what it needs: the rest, evenly.
  const spare = natural.length > 0 ? left / natural.length : 0;
  return given.map((value) => value + spare);
}

/** Scroll `scroller` the least that brings `element`, inside it, into view. */
export function reveal(scroller: HTMLElement, element: Element): void {
  const view = scroller.getBoundingClientRect();
  const box = element.getBoundingClientRect();
  if (box.top < view.top) {
    scroller.scrollTop -= view.top - box.top;
  } else if (box.bottom > view.bottom) {
    scroller.scrollTop += box.bottom - view.bottom;
  }
}

/** The parts of one map, and what makes them measure again. */
class MapRoom {
  private readonly parts = new Set<RoomPart>();
  private readonly container: HTMLElement;
  private readonly observer?: ResizeObserver;
  private frame?: number;
  private readonly onResize = () => this.measure();

  constructor(private readonly map: Map) {
    this.container = map.getContainer();
    map.on('resize', this.onResize);
    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(() => this.schedule());
      for (const name of CORNERS) {
        const corner = this.corner(name);
        if (corner) this.observer.observe(corner);
      }
    }
  }

  add(part: RoomPart): void {
    this.parts.add(part);
    // Once the controls added with it are in their corners.
    this.schedule();
  }

  /** Remove `part`; whether the room is empty, and gone. */
  remove(part: RoomPart): boolean {
    this.parts.delete(part);
    if (this.parts.size > 0) return false;
    this.map.off('resize', this.onResize);
    this.observer?.disconnect();
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
    return true;
  }

  /** Bound every scrolling part shown on the map by its share of the room of its side. */
  measure(): void {
    const box = this.container.getBoundingClientRect();
    const shown = [...this.parts].flatMap((part) => {
      const scroller = part.scroller();
      return scroller && part.control.contains(scroller) && part.control.isConnected ? [{ part, scroller }] : [];
    });
    if (box.height <= 0 || box.width <= 0) {
      for (const { scroller } of shown) scroller.style.maxHeight = '';
      for (const part of this.parts) {
        if (part.widthProperty) part.widthBox?.()?.style.removeProperty(part.widthProperty);
      }
      return;
    }
    // The width first: the height of a part's content follows it.
    const popovers = new Set(shown.filter(({ part }) => part.popover).map(({ part }) => part.control));
    for (const part of this.parts) this.bindWidth(part, box, popovers);
    for (const side of SIDES) {
      const top = this.corner(`top-${side}`);
      const bottom = this.corner(`bottom-${side}`);
      const parts = shown.filter(({ part }) => {
        const corner = part.control.parentElement;
        return corner !== null && (corner === top || corner === bottom);
      });
      if (parts.length === 0) continue;

      const held = (top ? top.getBoundingClientRect().bottom - box.top : 0) + (bottom ? box.bottom - bottom.getBoundingClientRect().top : 0);
      const scrolling = parts.reduce((sum, { scroller }) => sum + scroller.getBoundingClientRect().height, 0);
      const budget = box.height - MAP_MARGIN - (held - scrolling);
      const given = share(
        parts.map(({ scroller }) => scroller.scrollHeight),
        budget
      );
      parts.forEach(({ part, scroller }, index) => {
        scroller.style.maxHeight = `${Math.max(part.min, Math.floor(given[index]))}px`;
      });
    }
  }

  /**
   * Give `part` the width the map leaves beside the controls of the other
   * side next to it, `popovers` left out; see the module comment.
   */
  private bindWidth(part: RoomPart, box: DOMRect, popovers: Set<HTMLElement>): void {
    const element = part.widthBox?.();
    const property = part.widthProperty;
    const corner = part.control.parentElement;
    if (!element || !property || !corner || !part.control.isConnected || !part.control.contains(element)) return;
    const side = SIDES.find((name) => corner === this.corner(`top-${name}`) || corner === this.corner(`bottom-${name}`));
    if (!side) return;
    const other = side === 'left' ? 'right' : 'left';
    const own = element.getBoundingClientRect();
    let beside = 0;
    for (const opposite of [this.corner(`top-${other}`), this.corner(`bottom-${other}`)]) {
      for (const control of Array.from(opposite?.children ?? [])) {
        if (!(control instanceof HTMLElement) || popovers.has(control)) continue;
        const rect = control.getBoundingClientRect();
        if (rect.bottom <= own.top || rect.top >= own.bottom) continue;
        beside = Math.max(beside, rect.width + MAP_MARGIN);
      }
    }
    const width = Math.floor(box.width - 2 * MAP_MARGIN - beside);
    element.style.setProperty(property, `${Math.max(part.minWidth ?? 0, width)}px`);
  }

  /** The corner `name` of this map, not of a map inside one of its controls. */
  private corner(name: string): HTMLElement | null {
    return this.container.querySelector<HTMLElement>(`:scope > .maplibregl-control-container > .maplibregl-ctrl-${name}`);
  }

  private schedule(): void {
    if (this.frame !== undefined || typeof requestAnimationFrame === 'undefined') return;
    this.frame = requestAnimationFrame(() => {
      this.frame = undefined;
      this.measure();
    });
  }
}

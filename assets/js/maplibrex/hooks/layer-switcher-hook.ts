/**
 * LayerSwitcherHook - the hook of `<.layer_switcher>` (#206)
 *
 * The switcher is HTML the server renders: the component's content element
 * (`#<id>-content`), a `<button data-layer-switcher-button>` with
 * `aria-expanded`, and a panel (`#<id>-panel`) of radio buttons for the
 * bases and checkboxes for the overlays and the groups' headings. The hook
 * shows it in a control on the map as `<.legend>`'s is shown
 * (core/slot-control.ts), a `maplibregl-ctrl-group` for its button: LiveView
 * patches it at home, where the hook brings it for each patch, and the
 * focus inside it stays through the patch. The browser owns what it
 * shows, which the hook puts back after every patch, which renders it
 * afresh:
 *
 * - The panel. The button opens and closes it; Escape inside the switcher
 *   closes it and gives the focus back to the button; a press anywhere
 *   outside the switcher closes it, once the press is done (its click), so
 *   that the press still does what it was aimed at. `open` is the state it starts in, and
 *   a new `open` from the LiveView opens or closes it.
 * - The bases. The one checked is the base the user chose, while that
 *   choice stands, or else the one whose `style` equals the style the map
 *   was given (core/style-change.ts, `styleOf`), compared by value; none
 *   when none does. Choosing one changes the map's style with
 *   `changeStyle`, as `map:set_style` does, and pushes
 *   `layer_switcher:base_changed` when `events` names it. The hook follows
 *   the map's style changes (`followStyleChanges`): one it did not make
 *   (the map hook's, for a new `style` from the LiveView, or a
 *   `map:set_style`) replaces the user's choice. The map hook applies its
 *   `style` only when it changes, so a re-render with the same `style`
 *   leaves the user's base. On a map rendered again under its id, the base
 *   the user chose is put back, once the style the map was created with has
 *   loaded.
 * - The overlays: a holder of the record of the visibility the user chose
 *   (core/layer-visibility.ts), as a legend is. An overlay is checked while
 *   one of its layers is shown; checking or unchecking it shows or hides
 *   them all, and pushes `layer_switcher:overlay_toggled`. A group's
 *   heading is checked while all of its overlays are on, unchecked while
 *   all are off, and mixed (`indeterminate`) otherwise; it turns them all
 *   off when all are on, and all on otherwise, with an event for each
 *   overlay that changed. `visible` is the state an overlay starts in: an
 *   overlay the switcher has not seen gives its layers that visibility,
 *   those the user has not chosen one for; a new `visible` from the
 *   LiveView gives it to all of them. Overlays are known by their key.
 * - `remember`: the base the user chose and the state of each overlay go
 *   to `localStorage` (`maplibrex:layer_switcher:<id>`) when the user
 *   chooses, and come back when the switcher mounts, before the overlays'
 *   `visible`; entries no longer there are left out. A new `style` from
 *   the LiveView forgets the base kept. Storage that throws (private mode,
 *   blocked) is left alone, silently.
 *
 * The open panel shares the height of the map with the other controls of
 * its side (core/control-room.ts): it takes what the controls of fixed size
 * leave, the switcher's button among them, at least `MIN_PANEL_HEIGHT`,
 * and scrolls inside; measured as it opens and closes (which a legend of
 * the same side needs too), after every patch, when the map resizes and
 * when a corner of the map changes size. An entry focused from the
 * keyboard is scrolled into view.
 */

import type { Map, StyleSpecification } from 'maplibre-gl';

import type { HookContext } from '../types';
import { renderedChild } from '../core/content-control';
import { type RoomShare, reveal, shareRoom } from '../core/control-room';
import { type VisibilityHolder, holdVisibility } from '../core/layer-visibility';
import type { ManagedControlConfig } from '../core/managed-control';
import { isEqual } from '../core/managed-item';
import { followMap } from '../core/map-manager';
import { push } from '../core/push';
import { SlotContent, type SlotElements } from '../core/slot-content';
import { SlotControl } from '../core/slot-control';
import { changeStyle, followStyleChanges, styleOf } from '../core/style-change';
import { isStyleReady, whenStyleReady } from '../core/style-ready';
import { createControlHook, readConfig } from './map-control-hook';

/** A base, as the component renders it into its config. */
interface Base {
  key: string;
  style: StyleSpecification | string;
}

interface SwitcherConfig extends ManagedControlConfig {
  remember?: boolean;
  bases?: Base[];
}

/** An overlay, as rendered. */
interface Overlay {
  input: HTMLInputElement;
  key: string;
  layers: string[];
  /** Its `visible`, as rendered. */
  visible: string;
  /** The group it is shown under, if any. */
  group?: string;
}

/** What `remember` keeps. */
interface Kept {
  base?: string | null;
  overlays?: Record<string, boolean>;
}

const SLOT_ELEMENTS: SlotElements = { body: 'maplibrex-layer-switcher-body', placeholder: 'maplibrex-layer-switcher-placeholder' };

const BUTTON = '[data-layer-switcher-button]';
const PANEL = '.maplibrex-layer-switcher-panel';
const BASE = 'input[data-layer-switcher-base]';
const OVERLAY = 'input[data-layer-switcher-overlay]';
const GROUP = 'input[data-layer-switcher-group]';
const OPEN = 'maplibrex-layer-switcher-open';
/** The least height of a panel bounded by the room in the map: three rows. */
const MIN_PANEL_HEIGHT = 64;
const BASE_CHANGED = 'layer_switcher:base_changed';
const OVERLAY_TOGGLED = 'layer_switcher:overlay_toggled';

/** The overlays of `slot`; one whose layers cannot be read is left out. */
function overlaysOf(slot: HTMLElement): Overlay[] {
  return [...slot.querySelectorAll<HTMLInputElement>(OVERLAY)].flatMap((input) => {
    try {
      const layers: unknown = JSON.parse(input.dataset.layerSwitcherLayers ?? '');
      if (!Array.isArray(layers) || !layers.every((id) => typeof id === 'string')) return [];
      const heading = input.closest('fieldset')?.querySelector<HTMLInputElement>(GROUP);
      return [
        {
          input,
          key: input.dataset.layerSwitcherOverlay ?? '',
          layers,
          visible: input.dataset.layerSwitcherVisible ?? 'true',
          group: heading?.dataset.layerSwitcherGroup
        }
      ];
    } catch {
      return [];
    }
  });
}

/** The `localStorage` of the page, or none where the browser refuses it. */
function storage(): Storage | undefined {
  try {
    return globalThis.localStorage ?? undefined;
  } catch {
    return undefined;
  }
}

/** The switcher of one component. */
class Switcher {
  readonly content: SlotContent;
  private config: SwitcherConfig;
  private open = false;
  /** The `open` last rendered; a new one opens or closes the panel. */
  private seenOpen?: string;
  private readonly visibility: VisibilityHolder;
  /** The `visible` each overlay was last rendered with, by its key. */
  private seen = new globalThis.Map<string, string>();
  /** The base the user chose, by key, while that choice stands. */
  private chosenBase?: string;
  /** The map, while one is registered under the map id. */
  private map?: Map;
  /** The panel's share of the height of the map, while the switcher is on one. */
  private room?: RoomShare;
  /** Set while the switcher changes the map's style itself. */
  private changing = false;
  private readonly stopFollowing: () => void;
  private readonly onPress = (event: Event) => this.pressed(event);

  constructor(
    private readonly hook: HookContext,
    home: HTMLElement,
    slot: HTMLElement,
    config: SwitcherConfig
  ) {
    this.config = config;
    this.content = new SlotContent(home, slot, SLOT_ELEMENTS);
    this.visibility = holdVisibility(config.mapId, () => this.render());
    const body = this.content.body;
    body.addEventListener('click', (event) => this.clicked(event));
    body.addEventListener('change', (event) => this.changed(event));
    body.addEventListener('keydown', (event) => this.keyed(event as KeyboardEvent));
    body.addEventListener('focusin', (event) => this.focused(event));
    // On the click that ends a press, not as it starts: see `pressed`.
    document.addEventListener('click', this.onPress, true);
    if (config.remember) this.restore();
    this.stopFollowing = followMap(config.mapId, (map) => this.attach(map));
  }

  /**
   * LiveView rendered the switcher afresh, with `config`: hold the layers of
   * its overlays now, give a new overlay, or one with a new `visible`, its
   * state, take a new `open`, and put back what the browser holds.
   */
  sync(config: SwitcherConfig): void {
    this.config = config;
    const slot = this.content.slot;
    const open = slot.dataset.layerSwitcherOpen ?? 'false';
    if (open !== this.seenOpen) this.open = open === 'true';
    this.seenOpen = open;

    const overlays = overlaysOf(slot);
    this.visibility.hold(overlays.flatMap((overlay) => overlay.layers));
    const seen = new globalThis.Map<string, string>();
    for (const overlay of overlays) {
      const before = this.seen.get(overlay.key);
      const visible = overlay.visible !== 'false';
      if (before === undefined) {
        const unchosen = overlay.layers.filter((id) => !this.visibility.chosen(id));
        if (unchosen.length > 0) this.visibility.choose(unchosen, visible);
      } else if (before !== overlay.visible) {
        this.visibility.choose(overlay.layers, visible);
      }
      seen.set(overlay.key, overlay.visible);
    }
    this.seen = seen;
    this.render();
  }

  /** Put back what the browser holds. */
  render(): void {
    const slot = this.content.slot;
    slot.classList.toggle(OPEN, this.open);
    slot.querySelector(BUTTON)?.setAttribute('aria-expanded', String(this.open));
    const panel = this.panel();
    if (panel) panel.hidden = !this.open;
    this.measure();

    const base = this.shownBase();
    for (const input of slot.querySelectorAll<HTMLInputElement>(BASE)) {
      input.checked = input.dataset.layerSwitcherBase === base;
    }

    const overlays = overlaysOf(slot);
    for (const overlay of overlays) {
      overlay.input.checked = this.shown(overlay);
    }
    for (const heading of slot.querySelectorAll<HTMLInputElement>(GROUP)) {
      const members = overlays.filter((overlay) => overlay.group === heading.dataset.layerSwitcherGroup);
      const on = members.filter((overlay) => this.shown(overlay)).length;
      heading.checked = members.length > 0 && on === members.length;
      heading.indeterminate = on > 0 && on < members.length;
    }
  }

  /** The switcher is on `map`, as `element`: its open panel shares the height of the map. */
  follow(map: Map, element: HTMLElement): (mapRemoved: boolean) => void {
    const room = shareRoom(map, {
      control: element,
      min: MIN_PANEL_HEIGHT,
      scroller: () => (this.open ? (this.panel() ?? undefined) : undefined),
      // maplibrex.css draws the open panel above the other controls.
      popover: true
    });
    this.room = room;
    room.measure();
    return () => {
      room.stop();
      if (this.room === room) this.room = undefined;
    };
  }

  /** Measure the room of the map again: opened or closed, the panel changes every share of its side. */
  private measure(): void {
    this.room?.measure();
  }

  /** An entry focused, from the keyboard say: scroll the panel to show its row. */
  private focused(event: Event): void {
    const panel = this.panel();
    const target = event.target instanceof Element ? event.target : null;
    if (!panel || !target || !panel.contains(target)) return;
    reveal(panel, target.closest('label') ?? target);
  }

  dispose(): void {
    document.removeEventListener('click', this.onPress, true);
    this.stopFollowing();
    this.visibility.release();
    this.content.dispose();
  }

  /**
   * The map is registered under the map id: follow its style changes, and
   * put the user's base back on it, once the style it was created with has
   * loaded (MapLibre cannot diff a style that has not, and rebuilds it).
   */
  private attach(map: Map): (mapRemoved: boolean) => void {
    this.map = map;
    const unfollow = followStyleChanges(map, () => this.styleChanged());
    let cancel: (() => void) | undefined;
    if (isStyleReady(map)) {
      this.applyBase(map);
    } else {
      cancel = whenStyleReady(map, () => {
        cancel = undefined;
        this.applyBase(map);
        this.render();
      });
    }
    this.render();
    return () => {
      cancel?.();
      unfollow();
      if (this.map === map) this.map = undefined;
    };
  }

  /** The map's style changed: one the switcher did not make replaces the user's base. */
  private styleChanged(): void {
    if (this.changing) return;
    if (this.chosenBase !== undefined) {
      this.chosenBase = undefined;
      if (this.config.remember) this.store();
    }
    this.render();
  }

  /** Give `map` the base the user chose, unless it has that style already. */
  private applyBase(map: Map): void {
    const base = this.config.bases?.find((candidate) => candidate.key === this.chosenBase);
    if (!base || isEqual(styleOf(map), base.style)) return;
    this.changing = true;
    try {
      changeStyle(map, base.style);
    } catch (error) {
      console.error(`[MaplibreX] Error changing the style of map "${this.config.mapId}" to the base "${base.key}":`, error);
    } finally {
      this.changing = false;
    }
  }

  /** The key of the base to show as chosen, if any. */
  private shownBase(): string | undefined {
    if (this.chosenBase !== undefined) return this.chosenBase;
    const map = this.map;
    if (!map) return undefined;
    const style = styleOf(map);
    return this.config.bases?.find((base) => isEqual(base.style, style))?.key;
  }

  private shown(overlay: Overlay): boolean {
    return overlay.layers.some((id) => this.visibility.visible(id));
  }

  private panel(): HTMLElement | null {
    return this.content.slot.querySelector<HTMLElement>(PANEL);
  }

  private setOpen(open: boolean): void {
    if (open === this.open) return;
    this.open = open;
    this.render();
  }

  private clicked(event: Event): void {
    const target = event.target instanceof Element ? event.target : null;
    const button = target?.closest(BUTTON);
    if (button && this.content.slot.contains(button)) this.setOpen(!this.open);
  }

  private changed(event: Event): void {
    const input = event.target instanceof HTMLInputElement ? event.target : null;
    if (!input || !this.content.slot.contains(input)) return;
    if (input.matches(BASE)) {
      this.chooseBase(input.dataset.layerSwitcherBase ?? '');
    } else if (input.matches(OVERLAY)) {
      const overlay = overlaysOf(this.content.slot).find((candidate) => candidate.input === input);
      if (overlay) this.turn([overlay], input.checked);
    } else if (input.matches(GROUP)) {
      const members = overlaysOf(this.content.slot).filter((overlay) => overlay.group === input.dataset.layerSwitcherGroup);
      this.turn(members, !members.every((overlay) => this.shown(overlay)));
    }
  }

  private chooseBase(key: string): void {
    const base = this.config.bases?.find((candidate) => candidate.key === key);
    if (!base) return;
    this.chosenBase = key;
    if (this.map) this.applyBase(this.map);
    this.render();
    if (this.config.remember) this.store();
    push(this.hook, BASE_CHANGED, {
      switcher_id: this.hook.el.id,
      key,
      ...(typeof base.style === 'string' && { style: base.style })
    });
  }

  /** Turn `overlays` on or off; an event for each that changed. */
  private turn(overlays: Overlay[], visible: boolean): void {
    const changing = overlays.filter((overlay) => this.shown(overlay) !== visible);
    this.visibility.choose(
      overlays.flatMap((overlay) => overlay.layers),
      visible
    );
    this.render();
    if (this.config.remember) this.store();
    for (const overlay of changing) {
      push(this.hook, OVERLAY_TOGGLED, { switcher_id: this.hook.el.id, key: overlay.key, layers: overlay.layers, visible });
    }
  }

  private keyed(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || !this.open) return;
    event.preventDefault();
    this.setOpen(false);
    this.content.slot.querySelector<HTMLElement>(BUTTON)?.focus();
  }

  /**
   * A press anywhere: one outside the switcher closes the panel, on the
   * click that ends it, heard first (capture), once the browser has chosen
   * what the click is for: the press does what it was aimed at, and then
   * the panel closes. Closed as the press starts, the panel would give its
   * room to the controls of its side (core/control-room.ts) under the
   * pointer, a legend would grow there, and the press would end on
   * something else: no click, or a click on another element. A drag of the
   * map ends in a click on the map too, and closes it then.
   */
  private pressed(event: Event): void {
    if (!this.open) return;
    const target = event.target;
    if (target instanceof Node && this.content.slot.contains(target)) return;
    this.setOpen(false);
  }

  private get storageKey(): string {
    return `maplibrex:layer_switcher:${this.hook.el.id}`;
  }

  /** What `remember` kept: the base, and the overlays, that still exist. */
  private restore(): void {
    let kept: Kept | undefined;
    try {
      const text = storage()?.getItem(this.storageKey);
      kept = text ? (JSON.parse(text) as Kept) : undefined;
    } catch {
      // Storage refused, or what it holds is not ours: nothing to give back.
      return;
    }
    if (!kept || typeof kept !== 'object') return;
    if (typeof kept.base === 'string' && this.config.bases?.some((base) => base.key === kept.base)) {
      this.chosenBase = kept.base;
    }
    const overlays = overlaysOf(this.content.slot);
    for (const [key, visible] of Object.entries(kept.overlays ?? {})) {
      const overlay = overlays.find((candidate) => candidate.key === key);
      if (overlay && typeof visible === 'boolean') this.visibility.choose(overlay.layers, visible);
    }
  }

  /** Keep the base chosen and the state of each overlay for the next visit. */
  private store(): void {
    const overlays = Object.fromEntries(overlaysOf(this.content.slot).map((overlay) => [overlay.key, this.shown(overlay)]));
    try {
      storage()?.setItem(this.storageKey, JSON.stringify({ base: this.chosenBase ?? null, overlays }));
    } catch {
      // Storage refused (a private window, a full quota): the switcher works without remembering.
    }
  }
}

interface LayerSwitcherHookContext extends HookContext {
  _maplibrex_switcher?: Switcher;
}

export const LayerSwitcherHook = createControlHook<SwitcherConfig, SlotControl>({
  name: 'layer switcher',
  defaultPosition: 'top-right',
  behaviour: (hook: LayerSwitcherHookContext) => {
    const slot = renderedChild(hook.el, `${hook.el.id}-content`);
    const config = readConfig<SwitcherConfig>(hook.el);
    if (!slot || !config) throw new Error(`Content element not found for layer switcher "${hook.el.id}"`);
    const switcher = new Switcher(hook, hook.el, slot, config);
    hook._maplibrex_switcher = switcher;
    switcher.sync(config);
    return {
      create: () => new SlotControl(switcher.content, ['maplibregl-ctrl-group']),
      listen: (_control, _config, place) => switcher.follow(place.map, place.element)
    };
  },
  // LiveView patches the switcher where it rendered it.
  beforeUpdate(hook: LayerSwitcherHookContext) {
    hook._maplibrex_switcher?.content.hold();
  },
  afterUpdate(hook: LayerSwitcherHookContext, _control, config) {
    const switcher = hook._maplibrex_switcher;
    switcher?.content.release();
    switcher?.sync(config);
  },
  setUp(hook: LayerSwitcherHookContext) {
    return () => {
      hook._maplibrex_switcher?.dispose();
      hook._maplibrex_switcher = undefined;
    };
  }
});

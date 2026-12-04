/**
 * LegendHook - the hook of `<.legend>` (#177)
 *
 * The legend is HTML the server renders: the component's content element
 * (`#<id>-content`), a heading and a list of entries. The hook shows it in
 * a control on the map, through the shared control lifecycle
 * (hooks/map-control-hook.ts) and a `SlotControl` (core/slot-control.ts):
 * the element itself moves onto the map, as a popup's slot does
 * (core/slot-content.ts), and LiveView patches it at home, where the hook
 * brings it for each patch (`beforeUpdate`) and from where it shows it again
 * (`updated`), with the focus inside it where it was. A new `position` moves
 * the control. A map style change leaves it alone, and a map rendered again
 * gets it back.
 *
 * Collapsing (`collapsible`). The title is then a `<button
 * data-legend-toggle>` with `aria-expanded`, which the server always renders
 * open. A press collapses the legend to its title, in the browser: the
 * button says `aria-expanded="false"`, the list is `hidden` and the content
 * element has the class `maplibrex-legend-collapsed`. The hook keeps that
 * state for as long as it lives and puts it back after every patch, which
 * renders the legend open again; a legend that is no longer collapsible is
 * shown whole, and starts open when it is collapsible again.
 *
 * Items that hide and show layers (`layers`). The server renders such an
 * item as a `<button data-legend-layers data-legend-visible>` with
 * `aria-pressed`, from its `layers` and `visible`. The legend is a holder
 * of the record of the visibility the user chose for the layers of its map
 * (core/layer-visibility.ts): it holds the layers of its items, and puts
 * back after every patch, and whenever the record changes (another legend,
 * a layer switcher, the LiveView's own `visibility` for a layer), whether
 * each item's layers are shown: `aria-pressed="true"` while one of them
 * is. A press hides them all, or shows them all, and pushes
 * `legend:layer_toggled` when `events` names it. An item's `visible` is the
 * state it starts in: an item the legend has not seen before gives its
 * layers that visibility, those the user has not chosen one for already;
 * an item rendered with another `visible` than before (a new statement
 * from the LiveView) gives it to all of its layers. Items are known by
 * their layers.
 *
 * A long legend (#177, browser check). Its list takes no more height than
 * the room left in the map, below the legend in a top corner and above it
 * in a bottom one (core/control-room.ts), and scrolls inside, its title
 * above it: measured after every patch, when the map resizes and when a
 * control of the same corner changes size. An entry focused from the
 * keyboard is scrolled into view.
 */

import type { Map as MapLibreMap } from 'maplibre-gl';

import type { HookContext } from '../types';
import { renderedChild } from '../core/content-control';
import { followRoom, reveal, roomIn } from '../core/control-room';
import { type VisibilityHolder, holdVisibility } from '../core/layer-visibility';
import type { ManagedControlConfig } from '../core/managed-control';
import { push } from '../core/push';
import { SlotContent, type SlotElements } from '../core/slot-content';
import { SlotControl } from '../core/slot-control';
import { createControlHook, readConfig } from './map-control-hook';

/** The elements the legend is shown in on the map, and held at home with. */
const SLOT_ELEMENTS: SlotElements = { body: 'maplibrex-legend-body', placeholder: 'maplibrex-legend-placeholder' };

const TOGGLE = '[data-legend-toggle]';
const ENTRY = '[data-legend-layers]';
const COLLAPSED = 'maplibrex-legend-collapsed';
const TOGGLED = 'legend:layer_toggled';
const LIST = '.maplibrex-legend-items';
/** The least height a list bounded by the room in the map takes: two rows. */
const MIN_LIST_HEIGHT = 48;

/** An item that hides and shows layers, as rendered. */
interface Entry {
  button: HTMLElement;
  layers: string[];
  /** Its layers, as one key: how the legend knows the item from one patch to the next. */
  key: string;
  /** Its `visible`, as rendered. */
  visible: string;
}

/** The items of `slot` that hide and show layers, with their layers; an item whose layers cannot be read is left out. */
function entriesOf(slot: HTMLElement): Entry[] {
  return [...slot.querySelectorAll<HTMLElement>(ENTRY)].flatMap((button) => {
    try {
      const layers: unknown = JSON.parse(button.dataset.legendLayers ?? '');
      if (!Array.isArray(layers) || !layers.every((id) => typeof id === 'string')) return [];
      return [{ button, layers, key: JSON.stringify(layers), visible: button.dataset.legendVisible ?? 'true' }];
    } catch {
      return [];
    }
  });
}

/**
 * The legend of one component: its content, where it is shown, whether it
 * is collapsed, and its items that hide and show layers.
 */
class Legend {
  readonly content: SlotContent;
  private collapsed = false;
  private readonly visibility: VisibilityHolder;
  /** The `visible` each item was last rendered with, by its key. */
  private seen = new Map<string, string>();
  /** The map's element, while the legend is on a map: what bounds its height. */
  private container?: HTMLElement;
  private config: ManagedControlConfig;

  constructor(
    private readonly hook: HookContext,
    home: HTMLElement,
    slot: HTMLElement,
    config: ManagedControlConfig
  ) {
    this.config = config;
    this.content = new SlotContent(home, slot, SLOT_ELEMENTS);
    this.visibility = holdVisibility(config.mapId, () => this.render());
    // The body holds the legend for as long as the hook lives, whatever
    // LiveView patches inside it.
    this.content.body.addEventListener('click', (event) => this.onClick(event));
    this.content.body.addEventListener('focusin', (event) => this.onFocus(event));
  }

  /** The legend is on `map`, as `element`: bound its height by the room left there. */
  follow(map: MapLibreMap, element: HTMLElement): (mapRemoved: boolean) => void {
    this.container = map.getContainer();
    const stop = followRoom(map, element, () => this.measure());
    this.measure();
    return () => {
      stop();
      this.container = undefined;
    };
  }

  /** Take the new config, of a patch. */
  configure(config: ManagedControlConfig): void {
    this.config = config;
  }

  /**
   * LiveView rendered the legend afresh: hold the layers of its items now,
   * give a new item, or one with a new `visible`, its state, and put back
   * what the browser holds.
   */
  sync(): void {
    const entries = entriesOf(this.content.slot);
    this.visibility.hold(entries.flatMap((entry) => entry.layers));
    const seen = new Map<string, string>();
    for (const entry of entries) {
      const before = this.seen.get(entry.key);
      const visible = entry.visible !== 'false';
      if (before === undefined) {
        const unchosen = entry.layers.filter((id) => !this.visibility.chosen(id));
        if (unchosen.length > 0) this.visibility.choose(unchosen, visible);
      } else if (before !== entry.visible) {
        this.visibility.choose(entry.layers, visible);
      }
      seen.set(entry.key, entry.visible);
    }
    this.seen = seen;
    this.render();
  }

  /** Put back what the browser holds: whether the legend is collapsed, and whether each item's layers are shown. */
  render(): void {
    const slot = this.content.slot;
    const toggle = slot.querySelector<HTMLElement>(TOGGLE);
    if (!toggle) this.collapsed = false;
    toggle?.setAttribute('aria-expanded', String(!this.collapsed));
    const list = slot.querySelector<HTMLElement>('.maplibrex-legend-items');
    if (list) list.hidden = this.collapsed;
    slot.classList.toggle(COLLAPSED, this.collapsed);

    for (const entry of entriesOf(slot)) {
      const shown = entry.layers.some((id) => this.visibility.visible(id));
      entry.button.setAttribute('aria-pressed', String(shown));
    }
    this.measure();
  }

  /** Bound the list's height by the room left in the map, the title and padding aside. */
  private measure(): void {
    const container = this.container;
    const slot = this.content.slot;
    const list = slot.querySelector<HTMLElement>(LIST);
    if (!container || !list || this.collapsed || !slot.isConnected) return;
    const room = roomIn(container, slot, (this.config.position ?? '').startsWith('bottom'));
    if (room === undefined) {
      list.style.maxHeight = '';
      return;
    }
    const aside = slot.getBoundingClientRect().height - list.getBoundingClientRect().height;
    list.style.maxHeight = `${Math.max(MIN_LIST_HEIGHT, Math.floor(room - aside))}px`;
  }

  /** An entry focused, from the keyboard say: scroll the list to show it. */
  private onFocus(event: Event): void {
    const list = this.content.slot.querySelector<HTMLElement>(LIST);
    const target = event.target instanceof Element ? event.target : null;
    if (!list || !target || !list.contains(target)) return;
    reveal(list, target);
  }

  dispose(): void {
    this.visibility.release();
    this.content.dispose();
  }

  private onClick(event: Event): void {
    const target = event.target instanceof Element ? event.target : null;
    const toggle = target?.closest(TOGGLE);
    if (toggle && this.content.slot.contains(toggle)) {
      this.collapsed = !this.collapsed;
      this.render();
      return;
    }
    const button = target?.closest<HTMLElement>(ENTRY);
    const entry = button && entriesOf(this.content.slot).find((candidate) => candidate.button === button);
    if (!entry) return;
    const visible = button.getAttribute('aria-pressed') !== 'true';
    this.visibility.choose(entry.layers, visible);
    push(this.hook, TOGGLED, { legend_id: this.hook.el.id, layers: entry.layers, visible });
  }
}

interface LegendHookContext extends HookContext {
  _maplibrex_legend?: Legend;
}

export const LegendHook = createControlHook<ManagedControlConfig, SlotControl>({
  name: 'legend',
  defaultPosition: 'bottom-left',
  behaviour: (hook: LegendHookContext) => {
    const slot = renderedChild(hook.el, `${hook.el.id}-content`);
    const config = readConfig<ManagedControlConfig>(hook.el);
    if (!slot || !config) throw new Error(`Content element not found for legend "${hook.el.id}"`);
    const legend = new Legend(hook, hook.el, slot, config);
    hook._maplibrex_legend = legend;
    legend.sync();
    return {
      create: () => new SlotControl(legend.content),
      listen: (_control, _config, place) => legend.follow(place.map, place.element)
    };
  },
  // LiveView patches the legend where it rendered it.
  beforeUpdate(hook: LegendHookContext) {
    hook._maplibrex_legend?.content.hold();
  },
  afterUpdate(hook: LegendHookContext, _control, config) {
    const legend = hook._maplibrex_legend;
    legend?.configure(config);
    legend?.content.release();
    legend?.sync();
  },
  setUp(hook: LegendHookContext) {
    return () => {
      hook._maplibrex_legend?.dispose();
      hook._maplibrex_legend = undefined;
    };
  }
});

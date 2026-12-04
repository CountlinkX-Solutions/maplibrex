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
 */

import type { HookContext } from '../types';
import { renderedChild } from '../core/content-control';
import type { ManagedControlConfig } from '../core/managed-control';
import { SlotContent, type SlotElements } from '../core/slot-content';
import { SlotControl } from '../core/slot-control';
import { createControlHook } from './map-control-hook';

/** The elements the legend is shown in on the map, and held at home with. */
const SLOT_ELEMENTS: SlotElements = { body: 'maplibrex-legend-body', placeholder: 'maplibrex-legend-placeholder' };

const TOGGLE = '[data-legend-toggle]';
const COLLAPSED = 'maplibrex-legend-collapsed';

/** The legend of one component: its content, where it is shown, and whether it is collapsed. */
class Legend {
  readonly content: SlotContent;
  private collapsed = false;

  constructor(home: HTMLElement, slot: HTMLElement) {
    this.content = new SlotContent(home, slot, SLOT_ELEMENTS);
    // The body holds the legend for as long as the hook lives, whatever
    // LiveView patches inside it.
    this.content.body.addEventListener('click', (event) => this.onClick(event));
  }

  /** Put back what the browser holds, after LiveView rendered the legend afresh. */
  render(): void {
    const slot = this.content.slot;
    const toggle = slot.querySelector<HTMLElement>(TOGGLE);
    if (!toggle) this.collapsed = false;
    toggle?.setAttribute('aria-expanded', String(!this.collapsed));
    const list = slot.querySelector<HTMLElement>('.maplibrex-legend-items');
    if (list) list.hidden = this.collapsed;
    slot.classList.toggle(COLLAPSED, this.collapsed);
  }

  private onClick(event: Event): void {
    const target = event.target instanceof Element ? event.target : null;
    const toggle = target?.closest(TOGGLE);
    if (!toggle || !this.content.slot.contains(toggle)) return;
    this.collapsed = !this.collapsed;
    this.render();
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
    if (!slot) throw new Error(`Content element not found for legend "${hook.el.id}"`);
    const legend = new Legend(hook.el, slot);
    hook._maplibrex_legend = legend;
    legend.render();
    return { create: () => new SlotControl(legend.content) };
  },
  // LiveView patches the legend where it rendered it.
  beforeUpdate(hook: LegendHookContext) {
    hook._maplibrex_legend?.content.hold();
  },
  afterUpdate(hook: LegendHookContext) {
    const legend = hook._maplibrex_legend;
    legend?.content.release();
    legend?.render();
  },
  setUp(hook: LegendHookContext) {
    return () => {
      hook._maplibrex_legend?.content.dispose();
      hook._maplibrex_legend = undefined;
    };
  }
});

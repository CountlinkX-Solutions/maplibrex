/**
 * ControlButtonHook - Hook for the ControlButton component
 *
 * Shows the component's button (its `#<id>-button` element) as a map
 * control, through the shared control lifecycle (hooks/map-control-hook.ts)
 * and a `ContentControl` (core/content-control.ts): the button itself moves
 * onto the map, and LiveView keeps patching it there. `active` and `tooltip`
 * apply to the button in place, the icon and `class` are patched by
 * LiveView, and a new `position` moves the control.
 *
 * Nested in a `control_group` or a `control` (inside the content element
 * they render with `data-maplibrex-control-content`), the button is shown
 * where it is, in the group's control, instead of as a control of its own
 * (#38): the component's element, hidden as rendered, is shown with
 * `display: contents`, so the button lays out as a child of the group. It
 * moves with the group, and LiveView patches it there. `position` and
 * `map_id` do not count then. Whether a button is nested is decided at
 * mount.
 */

import type { ControlButtonConfig, HookContext, LiveViewHook } from '../types';
import { ContentControl, renderedChild } from '../core/content-control';
import type { ManagedControlConfig } from '../core/managed-control';
import { createControlHook, readConfig } from './map-control-hook';

type Config = ControlButtonConfig & ManagedControlConfig;

/**
 * The component puts `phx-click`, `phx-value-*` and friends on the hidden
 * wrapper (`{@rest}`), but the button is moved into the map's control
 * container, so clicks on it never bubble through the wrapper. Copy the
 * event bindings (and the attributes that parameterise them) onto the button
 * so LiveView sees them where the click happens. Lifecycle and patching
 * attributes (`phx-hook`, `phx-update`, `phx-mounted`, ...) stay on the wrapper,
 * and so do `phx-window-*` bindings: LiveView runs those for every element
 * carrying them, hidden or not, so a copy would push each event twice.
 */
const FORWARDED_BINDINGS = new Set([
  'phx-click',
  'phx-click-away',
  'phx-keydown',
  'phx-keyup',
  'phx-focus',
  'phx-blur',
  'phx-key',
  'phx-debounce',
  'phx-throttle',
  'phx-target',
  'phx-disable-with'
]);

function isForwarded(name: string): boolean {
  return FORWARDED_BINDINGS.has(name) || name.startsWith('phx-value-');
}

/** Syncs bindings onto `to`, dropping ones forwarded earlier that are gone. */
function forwardBindings(from: HTMLElement, to: HTMLElement, previous: Set<string> = new Set()): Set<string> {
  const current = new Set<string>();
  Array.from(from.attributes).forEach((attr) => {
    if (isForwarded(attr.name)) {
      to.setAttribute(attr.name, attr.value);
      current.add(attr.name);
    }
  });
  previous.forEach((name) => {
    if (!current.has(name)) to.removeAttribute(name);
  });
  return current;
}

/** The bindings forwarded from each component's element onto its button. */
const forwarded = new WeakMap<HTMLElement, Set<string>>();

/**
 * Bring `button`, as LiveView last rendered it, in line with the component:
 * its bindings, its active state and its tooltip.
 */
function syncButton(el: HTMLElement, button: HTMLElement, config: Config): void {
  forwarded.set(el, forwardBindings(el, button, forwarded.get(el)));
  button.classList.toggle('maplibregl-ctrl-active', !!config.active);
  if (config.tooltip) {
    button.title = config.tooltip;
    button.setAttribute('aria-label', config.tooltip);
  } else {
    button.removeAttribute('title');
    button.removeAttribute('aria-label');
  }
}

const renderedButton = (el: HTMLElement, id: string) => renderedChild(el, `${id}-button`);

/** The content element of a group or control that `el` is rendered in, if any. */
const NESTING_CONTENT = '[data-maplibrex-control-content]';

/** Show a nested button's component element, hidden as rendered, in place, with its button in line. */
function showInPlace(el: HTMLElement): void {
  const config = readConfig<Config>(el);
  if (!config) return;
  el.style.display = 'contents';
  const button = renderedButton(el, config.id);
  if (button) syncButton(el, button, config);
}

/** A button on the map as a control of its own. */
const StandaloneButtonHook = createControlHook<Config, ContentControl>({
  name: 'control button',
  defaultPosition: 'top-right',
  behaviour: (hook: HookContext) => ({
    create(config) {
      const button = renderedButton(hook.el, config.id);
      if (!button) throw new Error(`Button element not found for control button "${config.id}"`);
      syncButton(hook.el, button, config);
      return new ContentControl(button, hook.el);
    }
  }),
  // LiveView patches the button where it rendered it, which keeps the focus on it (#212).
  beforeUpdate(_hook, control) {
    control?.hold();
  },
  // LiveView renders the button back into the component's element, with
  // only its server-rendered attributes: show it on the map again, with its
  // bindings and active state.
  afterUpdate(hook, control, config) {
    const rendered = renderedButton(hook.el, config.id);
    if (control && rendered) control.attach(rendered);
    const button = control?.shown ?? rendered;
    if (button) syncButton(hook.el, button, config);
  }
});

interface ControlButtonHookContext extends HookContext {
  /** The button is nested in a group or control, and shown where it is. */
  _maplibrex_nested?: boolean;
}

export const ControlButtonHook: LiveViewHook = {
  mounted(this: ControlButtonHookContext) {
    if (this.el.parentElement?.closest(NESTING_CONTENT)) {
      this._maplibrex_nested = true;
      try {
        showInPlace(this.el);
      } catch (error) {
        console.error('[MaplibreX] Error mounting control button:', error);
      }
      return;
    }
    StandaloneButtonHook.mounted.call(this);
  },

  beforeUpdate(this: ControlButtonHookContext) {
    if (!this._maplibrex_nested) StandaloneButtonHook.beforeUpdate?.call(this);
  },

  updated(this: ControlButtonHookContext) {
    if (!this._maplibrex_nested) {
      StandaloneButtonHook.updated?.call(this);
      return;
    }
    // LiveView renders the element hidden again, and the button with only
    // its server-rendered attributes.
    try {
      showInPlace(this.el);
    } catch (error) {
      console.error('[MaplibreX] Error updating control button:', error);
    }
  },

  destroyed(this: ControlButtonHookContext) {
    if (!this._maplibrex_nested) StandaloneButtonHook.destroyed?.call(this);
  }
};

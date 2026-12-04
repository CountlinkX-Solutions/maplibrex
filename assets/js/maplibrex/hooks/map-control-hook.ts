/**
 * createControlHook - the LiveView hook shared by the control components (#3)
 *
 * The navigation, scale, fullscreen, geolocate, attribution and terrain
 * controls, and `control`, `control_group` and `control_button`, render the
 * same kind of element: a hidden `<div>` with the control's `data-config`
 * (its `id`, `mapId`, `position` and options). This hook hands that config to
 * a `ManagedControl` (core/managed-control.ts), which keeps the control on
 * the map: it is added once the map is there, in any template order, follows
 * `updated()` (moved, changed in place or replaced, as the change needs),
 * keeps its place among the other controls in its corner and is removed by
 * `destroyed()`.
 *
 * Each component's hook only declares what is its own: the control it
 * creates, the options MapLibre reads only when it creates it, what it
 * changes in place, the events it pushes (through `push`, core/push.ts, so
 * the component's `events` list applies) and the state a replacement takes
 * over.
 */

import type { IControl } from 'maplibre-gl';

import type { HookContext, LiveViewHook } from '../types';
import { type ControlBehaviour, type ManagedControlConfig, type ControlPosition, ManagedControl } from '../core/managed-control';

export interface ControlHookDefinition<C extends ManagedControlConfig, K extends IControl> {
  /** Names the control in console messages, e.g. "navigation control". */
  name: string;
  /** The corner for a config without a valid `position`, MapLibre's default for the control. */
  defaultPosition: ControlPosition;
  /** What the control does for the component on `hook`. */
  behaviour(hook: HookContext): ControlBehaviour<C, K>;
  /**
   * Runs in `beforeUpdate()`, as LiveView is about to patch the component's
   * element, with the control on the map, if any; for the components that
   * bring their element home for the patch, to keep the focus inside it
   * (core/slot-control.ts, core/content-control.ts).
   */
  beforeUpdate?(hook: HookContext, control: K | undefined): void;
  /**
   * Runs at the end of each `updated()`, with the control on the map, if
   * any; for the components whose content LiveView patches back into their
   * element.
   */
  afterUpdate?(hook: HookContext, control: K | undefined, config: C): void;
  /** The control starts off the map, until `setUp` shows it (`ManagedControl.setShown`). */
  hidden?: boolean;
  /**
   * Runs once the hook's ManagedControl exists, in `mounted()`; what it
   * returns runs in `destroyed()`, before the control is removed.
   */
  setUp?(hook: HookContext, managed: ManagedControl<C, K>, config: C): (() => void) | void;
}

interface ControlHookContext<C extends ManagedControlConfig, K extends IControl> extends HookContext {
  _maplibrex_control?: ManagedControl<C, K>;
  _maplibrex_control_teardown?: () => void;
}

export function readConfig<C>(el: HTMLElement): C | undefined {
  const config = el.dataset.config;
  return config ? JSON.parse(config) : undefined;
}

export function createControlHook<C extends ManagedControlConfig, K extends IControl>(
  definition: ControlHookDefinition<C, K>
): LiveViewHook {
  const beforeUpdate = definition.beforeUpdate;
  return {
    ...(beforeUpdate && {
      beforeUpdate(this: ControlHookContext<C, K>) {
        const managed = this._maplibrex_control;
        if (!managed) return;
        try {
          beforeUpdate(this, managed.control);
        } catch (error) {
          console.error(`[MaplibreX] Error updating ${definition.name}:`, error);
        }
      }
    }),

    mounted(this: ControlHookContext<C, K>) {
      try {
        const config = readConfig<C>(this.el);
        if (!config) {
          console.error(`[MaplibreX] No config found on ${definition.name} element`);
          return;
        }

        const managed = new ManagedControl(this.el, config, definition.behaviour(this), {
          label: `${definition.name} "${config.id}"`,
          defaultPosition: definition.defaultPosition,
          shown: !definition.hidden
        });
        this._maplibrex_control = managed;
        this._maplibrex_control_teardown = definition.setUp?.(this, managed, config) ?? undefined;
      } catch (error) {
        console.error(`[MaplibreX] Error mounting ${definition.name}:`, error);
      }
    },

    updated(this: ControlHookContext<C, K>) {
      const managed = this._maplibrex_control;
      if (!managed) return;

      try {
        const config = readConfig<C>(this.el);
        if (!config) return;
        managed.update(config);
        definition.afterUpdate?.(this, managed.control, config);
      } catch (error) {
        console.error(`[MaplibreX] Error updating ${definition.name}:`, error);
      }
    },

    destroyed(this: ControlHookContext<C, K>) {
      const managed = this._maplibrex_control;
      if (!managed) return;
      const teardown = this._maplibrex_control_teardown;
      this._maplibrex_control = undefined;
      this._maplibrex_control_teardown = undefined;

      try {
        teardown?.();
        managed.destroy();
      } catch (error) {
        console.error(`[MaplibreX] Error removing ${definition.name}:`, error);
      }
    }
  };
}

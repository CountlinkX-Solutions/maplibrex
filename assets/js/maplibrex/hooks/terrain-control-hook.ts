/**
 * TerrainControlHook - Hook for the TerrainControl component
 *
 * A map control with a button that switches 3D terrain on and off, kept on
 * the map through the shared control lifecycle (hooks/map-control-hook.ts).
 * The terrain itself is kept by a `ManagedTerrain` (core/managed-terrain.ts),
 * the machinery of `<.terrain>` (#19):
 *
 * - switched on (`enabled={true}` at mount, a click, a new `enabled`), the
 *   terrain goes on once the map's style and the DEM source can take it, in
 *   any order, and comes back after a style change; a new
 *   `terrain_source_id` or `exaggeration` applies to it;
 * - switched off, or with the control removed, the terrain it set goes off;
 *   a map removed before the control, as a live navigation removes it, is
 *   left as it is, its style being gone;
 * - while the control is on a map it decides that map's terrain
 *   (`claimTerrain`): a `<.terrain>` on the same map stands by, and its
 *   terrain comes back when the last terrain control leaves the map.
 *
 * A new `position` moves the control, terrain and all; a render that leaves
 * `enabled` as it was keeps the state the user chose.
 *
 * Events pushed to the server (through `push`, core/push.ts: only those the
 * component's `events` list names, or all with `"all"`):
 * - `terrain_control:toggled`, with `enabled`, `source_id` and
 *   `exaggeration`, for a click, once the terrain is on or off as the click
 *   asked. A click MapLibre refuses pushes no `toggled`; a change the server
 *   makes (a new `enabled`) pushes none.
 * - `terrain_control:error`, with `error`, when MapLibre throws while setting
 *   or removing the terrain. A terrain that cannot be set leaves the control
 *   off.
 */

import type { IControl, Map } from 'maplibre-gl';

import type { HookContext } from '../types';
import type { ManagedControlConfig } from '../core/managed-control';
import { type DesiredTerrain, ManagedTerrain, claimTerrain } from '../core/managed-terrain';
import { push } from '../core/push';
import { createControlHook, readConfig } from './map-control-hook';

interface TerrainControlConfig extends ManagedControlConfig {
  terrainSourceId: string;
  exaggeration: number;
  enabled: boolean;
}

const desiredTerrain = (config: TerrainControlConfig): DesiredTerrain => ({
  source: config.terrainSourceId,
  exaggeration: config.exaggeration
});

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : 'Unknown error');

/** The control on the map: a button showing whether the terrain is switched on. */
class TerrainButton implements IControl {
  private container?: HTMLDivElement;
  private button?: HTMLButtonElement;

  constructor(
    private enabled: boolean,
    private readonly onClick: () => void
  ) {}

  onAdd(): HTMLElement {
    this.container = document.createElement('div');
    this.container.className = 'maplibregl-ctrl maplibregl-ctrl-group';

    this.button = document.createElement('button');
    this.button.className = 'maplibregl-ctrl-terrain';
    this.button.type = 'button';
    // Terrain icon (mountain / 3D)
    this.button.innerHTML = `
            <svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" stroke-width="2" fill="none">
              <path d="M3 20l6-8 4 4 8-12v16H3z"/>
            </svg>
          `;
    this.button.addEventListener('click', () => this.onClick());
    this.render();

    this.container.appendChild(this.button);
    return this.container;
  }

  onRemove(): void {
    this.container?.remove();
    this.container = undefined;
    this.button = undefined;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.render();
  }

  private render(): void {
    if (!this.button) return;
    this.button.style.backgroundColor = this.enabled ? '#4A90E2' : '';
    this.button.style.color = this.enabled ? '#ffffff' : '';
    this.button.title = this.enabled ? 'Disable 3D Terrain' : 'Enable 3D Terrain';
    this.button.setAttribute('aria-label', this.button.title);
    this.button.setAttribute('aria-pressed', String(this.enabled));
  }
}

/** A terrain control's switch, for as long as its component lives. */
class TerrainSwitch {
  private enabled: boolean;
  private config: TerrainControlConfig;
  private button?: TerrainButton;
  /** Whether the control is on a map: the terrain is kept only then. */
  private attached = false;
  /** Keeps the terrain on while the switch is on and the control on a map. */
  private terrain?: ManagedTerrain;
  /** The terrain being started could not be set: drop it once it is created. */
  private refusedWhileStarting = false;
  /** The state a click asked for, until the terrain is in it; `toggled` is pushed then. */
  private clicked?: boolean;

  constructor(
    private readonly hook: HookContext,
    config: TerrainControlConfig
  ) {
    this.config = config;
    this.enabled = config.enabled;
  }

  /** A new button for the control, showing the switch. */
  createButton(): TerrainButton {
    this.button = new TerrainButton(this.enabled, () => this.set(!this.enabled, true));
    return this.button;
  }

  /** The control is on a map now. */
  attach(): void {
    this.attached = true;
    if (this.enabled) this.start();
  }

  /**
   * The control left its map: drop the terrain, quietly. A map removed first
   * (`mapRemoved`), as a live navigation removes it, is left as it is: its
   * style is gone, and `setTerrain` would throw.
   */
  detach(mapRemoved: boolean): void {
    this.attached = false;
    this.clicked = undefined;
    const terrain = this.terrain;
    this.terrain = undefined;
    try {
      terrain?.destroy(mapRemoved);
    } catch (error) {
      console.warn('[MaplibreX] Could not disable terrain:', error);
    }
  }

  update(next: TerrainControlConfig, prev: TerrainControlConfig): void {
    this.config = next;
    if (next.enabled !== prev.enabled) {
      this.set(next.enabled, false);
    } else {
      this.terrain?.update(desiredTerrain(next));
    }
  }

  private set(enabled: boolean, byClick: boolean): void {
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    this.clicked = byClick ? enabled : undefined;
    this.button?.setEnabled(enabled);
    if (!this.attached) return;
    if (enabled) {
      this.start();
    } else {
      this.stop();
    }
  }

  private start(): void {
    this.refusedWhileStarting = false;
    const terrain = new ManagedTerrain(this.config.mapId, desiredTerrain(this.config), {
      onFirstEnable: () => this.reached(true),
      onError: (error) => this.refused(error)
    });
    if (this.refusedWhileStarting) {
      terrain.destroy();
      return;
    }
    this.terrain = terrain;
  }

  private stop(): void {
    const terrain = this.terrain;
    this.terrain = undefined;
    try {
      terrain?.destroy();
    } catch (error) {
      this.clicked = undefined;
      console.error('[MaplibreX] Error disabling terrain:', error);
      push(this.hook, 'terrain_control:error', { error: errorMessage(error) });
      return;
    }
    this.reached(false);
  }

  /** The terrain is on, or off, as the switch says: a click asking for that is done. */
  private reached(enabled: boolean): void {
    if (this.clicked !== enabled) return;
    this.clicked = undefined;
    push(this.hook, 'terrain_control:toggled', {
      enabled,
      source_id: this.config.terrainSourceId,
      exaggeration: this.config.exaggeration
    });
  }

  /** MapLibre would not set the terrain: the switch is off. */
  private refused(error: unknown): void {
    push(this.hook, 'terrain_control:error', { error: errorMessage(error) });
    this.enabled = false;
    this.clicked = undefined;
    this.button?.setEnabled(false);
    const terrain = this.terrain;
    this.terrain = undefined;
    if (terrain) {
      terrain.destroy();
    } else {
      this.refusedWhileStarting = true;
    }
  }
}

export const TerrainControlHook = createControlHook<TerrainControlConfig, TerrainButton>({
  name: 'terrain control',
  defaultPosition: 'top-right',
  behaviour: (hook) => {
    const terrainSwitch = new TerrainSwitch(hook, readConfig<TerrainControlConfig>(hook.el)!);
    return {
      create: () => terrainSwitch.createButton(),
      update: (_button, next, prev) => terrainSwitch.update(next, prev),
      listen(_button, _config, { map }: { map: Map }) {
        // The control decides the terrain first, then keeps its own.
        const release = claimTerrain(map);
        terrainSwitch.attach();
        return (mapRemoved) => {
          terrainSwitch.detach(mapRemoved);
          // A removed map has no terrain to hand back: released, it would
          // have a `<.terrain>` standing by try to set its own on it.
          if (!mapRemoved) release();
        };
      }
    };
  }
});

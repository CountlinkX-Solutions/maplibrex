/**
 * TerrainControlHook - Hook for the TerrainControl component
 *
 * A map control with a button that toggles 3D terrain on and off, kept on
 * the map through the shared control lifecycle (hooks/map-control-hook.ts).
 * `enabled`, `terrain_source_id` and `exaggeration` apply to the same control
 * when they change, and a new `position` moves it, terrain state and all.
 */

import type { IControl, Map } from 'maplibre-gl';

import type { ManagedControlConfig } from '../core/managed-control';
import { push } from '../core/push';
import { createControlHook } from './map-control-hook';

interface TerrainControlConfig extends ManagedControlConfig {
  terrainSourceId: string;
  exaggeration: number;
  enabled: boolean;
}

type Pusher = (event: string, payload: Record<string, unknown>) => void;

class TerrainControl implements IControl {
  private map?: Map;
  private container?: HTMLDivElement;
  private button?: HTMLButtonElement;

  constructor(
    private config: TerrainControlConfig,
    private enabled: boolean,
    private readonly pushEvent: Pusher,
    /** Told of every new state, so that a control created again starts from it. */
    private readonly onState: (enabled: boolean) => void
  ) {}

  onAdd(map: Map): HTMLElement {
    this.map = map;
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
    this.updateButton();

    this.button.addEventListener('click', () => {
      this.setEnabled(!this.enabled);
      this.pushEvent('terrain_control:toggled', {
        enabled: this.enabled,
        source_id: this.config.terrainSourceId,
        exaggeration: this.config.exaggeration
      });
    });

    this.container.appendChild(this.button);

    // Enable terrain straight away when it starts enabled
    if (this.enabled) this.toggleTerrain();

    return this.container;
  }

  onRemove(): void {
    this.container?.remove();
    this.map = undefined;
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    this.onState(enabled);
    this.toggleTerrain();
    this.updateButton();
  }

  /** Use the source and exaggeration of `config`; an enabled terrain is set again with them. */
  setTerrainOf(config: TerrainControlConfig): void {
    const changed = config.terrainSourceId !== this.config.terrainSourceId || config.exaggeration !== this.config.exaggeration;
    this.config = config;
    if (changed && this.enabled) this.toggleTerrain();
  }

  private toggleTerrain(): void {
    if (!this.map) return;

    try {
      if (this.enabled) {
        this.map.setTerrain({ source: this.config.terrainSourceId, exaggeration: this.config.exaggeration });
      } else {
        this.map.setTerrain(null);
      }
    } catch (error) {
      console.error('[MaplibreX] Error toggling terrain:', error);
      this.pushEvent('terrain_control:error', {
        error: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  }

  private updateButton(): void {
    if (!this.button) return;
    this.button.style.backgroundColor = this.enabled ? '#4A90E2' : '';
    this.button.style.color = this.enabled ? '#ffffff' : '';
    this.button.title = this.enabled ? 'Disable 3D Terrain' : 'Enable 3D Terrain';
    this.button.setAttribute('aria-label', this.button.title);
  }
}

export const TerrainControlHook = createControlHook<TerrainControlConfig, TerrainControl>({
  name: 'terrain control',
  defaultPosition: 'top-right',
  behaviour: (hook) => {
    /** The state the user or the assigns last set, for a control created again. */
    let enabled: boolean | undefined;
    return {
      create(config) {
        enabled ??= config.enabled;
        return new TerrainControl(
          config,
          enabled,
          (event, payload) => push(hook, event, payload),
          (state) => {
            enabled = state;
          }
        );
      },
      update(control, next, prev) {
        if (next.enabled !== prev.enabled) control.setEnabled(next.enabled);
        control.setTerrainOf(next);
      }
    };
  }
});

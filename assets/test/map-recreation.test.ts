/**
 * A map element removed and rendered again under the same id (#82), in a
 * real LiveView with the real MapHook, while the components that point at
 * the map stay on the page:
 *
 * - by `:if`, in two patches: the old map goes with its element, then a new
 *   element brings a new map;
 * - by a patch that replaces the element (here, a new tag under the same
 *   id): LiveView mounts the new element, and so registers its map, before
 *   it destroys the old one in the same patch.
 *
 * Either way the registry ends up with the new map, and every component
 * that outlived the old one is on the new one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import type { FakeMap } from './mocks/maplibre-gl';
import { type LiveViewHarness, renderLiveView, resetEnvironment } from './helpers';

const attr = (value: unknown) => JSON.stringify(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/** What `<.map id="m" ...>` renders (lib/maplibrex/components/map.ex), as a `tag` element. */
function mapElement(tag = 'div'): string {
  const config = { id: 'm', center: [0, 0], zoom: 5, style: { version: 8, sources: {}, layers: [] } };
  return `<${tag} id="m" phx-hook="MapHook" phx-update="ignore" data-config="${attr(config)}" class="maplibrex-map"></${tag}>`;
}

/** A component element, as the components render them: hidden, with its config. */
function component(id: string, hook: string, config: Record<string, unknown>): string {
  return `<div id="${id}" phx-hook="${hook}" data-config="${attr({ mapId: 'm', ...config })}" style="display: none;"></div>`;
}

const NAVIGATION = component('nav', 'NavigationControlHook', {
  id: 'nav',
  position: 'top-left',
  showCompass: true,
  showZoom: true,
  visualizePitch: false
});

/** The map registered under `m`. */
const registered = () => MapManager.get('m') as unknown as FakeMap;

/** The two ways LiveView renders the map again: each takes the page from `mapElement() + rest` to a new map. */
const RECREATIONS: [string, (lv: LiveViewHarness, rest: string) => void][] = [
  [
    ':if off, then on (two patches)',
    (lv, rest) => {
      lv.render(rest);
      lv.render(mapElement() + rest);
    }
  ],
  ['a patch that replaces the element', (lv, rest) => lv.render(mapElement('section') + rest)]
];

beforeEach(() => {
  // A map registered over another under its id says so; the one-patch replacement does that.
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe.each(RECREATIONS)('a map rendered again under its id, by %s (#82)', (_name, recreate) => {
  it('is the map registered under the id', () => {
    const lv = renderLiveView(mapElement(), { realMapHook: true });
    const first = registered();

    recreate(lv, '');

    expect(registered()).toBeDefined();
    expect(registered()).not.toBe(first);
    expect(registered().getContainer()).toBe(document.getElementById('m'));
    expect(first.remove).toHaveBeenCalledTimes(1);
  });

  it('gets the controls of the components that outlived the old one', () => {
    const lv = renderLiveView(mapElement() + NAVIGATION, { realMapHook: true });
    const first = registered();
    expect(first.controlPositions['top-left'].children).toHaveLength(1);

    recreate(lv, NAVIGATION);

    expect(registered()).not.toBe(first);
    expect(registered().controlPositions['top-left'].querySelectorAll('.maplibregl-ctrl-zoom-in')).toHaveLength(1);
  });
});

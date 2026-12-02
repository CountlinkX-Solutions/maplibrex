/**
 * A `<.marker>` with a slot shows that slot as the marker (#122).
 *
 * The marker shows the very elements LiveView rendered in the slot, moved
 * into the marker's element while the marker is on the map, as a popup
 * shows its slot (#66, core/slot-content.ts): ids are unique, and LiveView
 * keeps patching that content wherever it is shown. These tests run in a
 * real LiveView (see `renderLiveView`): the content must follow re-renders
 * without a new marker, and survive the marker moving, a style change, the
 * marker being rebuilt and the map being rendered again. A marker without a
 * slot is MapLibre's default pin, as before.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { changeStyle } from '../js/maplibrex/core/style-change';
import { type FakeMap, MARKER_POPUP_OFFSET, Marker } from './mocks/maplibre-gl';
import { renderLiveView, resetEnvironment } from './helpers';

const attr = (value: unknown) => JSON.stringify(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/** What `<.map id="map" />` renders: LiveView never patches inside it (lib/maplibrex/components/map.ex). */
const MAP = '<div id="map" phx-hook="MapHook" phx-update="ignore" class="maplibrex-map"></div>';

/**
 * What `<.marker id="pin" map_id="map" lng_lat={[1, 2]} events={:all} ...>slot</.marker>`
 * renders (lib/maplibrex/components/marker.ex); `slot` null renders no slot.
 */
function marker(slot: string | null, config: Record<string, unknown> = {}): string {
  const full = {
    id: 'pin',
    mapId: 'map',
    lngLat: [1, 2],
    color: '#3FB1CE',
    scale: 1,
    rotation: 0,
    draggable: false,
    pitchAlignment: 'auto',
    rotationAlignment: 'auto',
    events: 'all',
    ...config
  };
  // With a slot the element is hidden but laid out, so that the content keeps its CSS animations.
  const hidden =
    slot === null ? 'display: none;' : 'position: absolute; width: 0; height: 0; overflow: hidden; visibility: hidden;';
  const content =
    slot === null ? '' : `<div id="pin-content" data-marker-content style="display: contents;">\n    ${slot}\n  </div>`;
  return `<div id="pin" phx-hook="MarkerHook" data-config="${attr(full)}" style="${hidden}">${content}</div>`;
}

const dot = (state = 'idle', child = '<span id="ring"></span>') => `<span id="dot" class="${state}">${child}</span>`;
const count = (selector: string) => document.querySelectorAll(selector).length;
/** The current marker: the last one built. */
const current = () => Marker.instances[Marker.instances.length - 1];
const home = () => document.getElementById('pin')!;
const theMap = () => MapManager.get('map') as unknown as FakeMap;

/** A hook that records what LiveView does with the element it is on. */
function probe() {
  const calls: string[] = [];
  const hook = {
    mounted: () => calls.push('mounted'),
    updated: () => calls.push('updated'),
    destroyed: () => calls.push('destroyed')
  };
  return { calls, hooks: { Probe: hook } };
}

afterEach(resetEnvironment);

describe('a marker with slot content', () => {
  it('is the elements LiveView rendered in the slot, shown once as the marker on the map, at its position', () => {
    renderLiveView(MAP + marker(dot()));
    const shown = current().getElement();

    expect(Marker.instances).toHaveLength(1);
    expect(current().options.element).toBe(shown);
    expect(shown.parentNode).toBe(theMap().getCanvasContainer());
    expect(shown.querySelector('#dot')).toBe(document.getElementById('dot'));
    expect(count('#dot')).toBe(1);
    expect(home().querySelector('#dot')).toBeNull();
    expect(current().lngLat).toEqual([1, 2]);
  });

  it('follows LiveView patches in place, with no new marker: a class that changes, children that come and go', () => {
    const { calls, hooks } = probe();
    const inner = (text: string) => `<i id="inner" phx-hook="Probe">${text}</i>`;
    const lv = renderLiveView(MAP + marker(dot('idle', inner('one'))), { hooks });
    const el = document.getElementById('dot')!;

    lv.render(MAP + marker(dot('alert', inner('two') + '<b id="badge">!</b>')));

    expect(Marker.instances).toHaveLength(1);
    expect(document.getElementById('dot')).toBe(el);
    expect(el.className).toBe('alert');
    expect(current().getElement().querySelector('#badge')).not.toBeNull();
    expect(document.getElementById('inner')!.textContent).toBe('two');
    expect(calls).toEqual(['mounted', 'updated']);

    lv.render(MAP + marker(dot('idle', '')));
    expect(count('#badge') + count('#inner')).toBe(0);
    expect(calls).toEqual(['mounted', 'updated', 'destroyed']);
    expect(current().getElement().contains(el)).toBe(true);
  });

  it('stays shown as the marker moves and turns, with no new marker', () => {
    const lv = renderLiveView(MAP + marker(dot()));
    const el = document.getElementById('dot')!;

    lv.render(MAP + marker(dot('moving'), { lngLat: [3, 4], rotation: 90 }));

    expect(Marker.instances).toHaveLength(1);
    expect(current().setLngLat).toHaveBeenLastCalledWith([3, 4]);
    expect(current().setRotation).toHaveBeenLastCalledWith(90);
    expect(current().getElement().contains(el)).toBe(true);
    expect(el.className).toBe('moving');
  });

  it('stays shown through a map style change', () => {
    const lv = renderLiveView(MAP + marker(dot()));
    const el = document.getElementById('dot')!;

    changeStyle(theMap() as never, 'https://example.com/style.json');
    theMap().respondToStyleRequest();
    lv.render(MAP + marker(dot('after')));

    expect(Marker.instances).toHaveLength(1);
    expect(current().getElement().contains(el)).toBe(true);
    expect(el.className).toBe('after');
  });

  it('goes back into its element when the map goes, still patched, and shows on the map rendered in its place', () => {
    const { calls, hooks } = probe();
    const slot = (state: string) => dot(state, '<i id="inner" phx-hook="Probe"></i>');
    const lv = renderLiveView(MAP + marker(slot('idle')), { hooks });
    const el = document.getElementById('dot')!;
    const first = current();

    lv.render(marker(slot('idle')));
    expect(first.removed).toBe(true);
    expect(home().contains(el)).toBe(true);

    lv.render(marker(slot('waiting')));
    expect(el.className).toBe('waiting');

    lv.render(MAP + marker(slot('back')));
    expect(Marker.instances).toHaveLength(2);
    expect(current().map).toBe(theMap());
    expect(current().getElement().contains(el)).toBe(true);
    expect(el.className).toBe('back');
    expect(count('#dot')).toBe(1);
    expect(calls.filter((call) => call !== 'updated')).toEqual(['mounted']);
  });

  it('rendered before its map, shows once the map is there', () => {
    renderLiveView(marker(dot()) + MAP);

    expect(current().map).toBe(theMap());
    expect(current().getElement().querySelector('#dot')).toBe(document.getElementById('dot'));
  });

  it('removed from the page, takes its content along, and the hooks in it are destroyed', () => {
    const { calls, hooks } = probe();
    const lv = renderLiveView(MAP + marker(dot('idle', '<i id="inner" phx-hook="Probe"></i>')), { hooks });
    const first = current();

    lv.render(MAP);

    expect(first.removed).toBe(true);
    expect(first.getElement().isConnected).toBe(false);
    expect(count('#dot') + count('#inner')).toBe(0);
    expect(calls).toEqual(['mounted', 'destroyed']);
  });
});

describe('the marker options with slot content', () => {
  it('ignores color and scale, which are for the default pin: a change keeps the marker', () => {
    const lv = renderLiveView(MAP + marker(dot()));

    lv.render(MAP + marker(dot(), { color: '#ff0000', scale: 2 }));

    expect(Marker.instances).toHaveLength(1);
    expect(current().options.color).toBeUndefined();
    expect(current().options.scale).toBeUndefined();
  });

  it('builds a new marker for a new anchor, showing the same elements', () => {
    const lv = renderLiveView(MAP + marker(dot()));
    const el = document.getElementById('dot')!;
    const first = current();

    lv.render(MAP + marker(dot(), { anchor: 'bottom' }));

    expect(Marker.instances).toHaveLength(2);
    expect(first.removed).toBe(true);
    expect(first.getElement().contains(el)).toBe(false);
    expect(current().options.anchor).toBe('bottom');
    expect(current().getElement().contains(el)).toBe(true);
    expect(count('#dot')).toBe(1);
  });

  it('changes offset, draggable and the alignments in place, and pushes the drag events', () => {
    const lv = renderLiveView(MAP + marker(dot()));
    const el = document.getElementById('dot')!;

    lv.render(MAP + marker(dot(), { offset: [0, -10], draggable: true, pitchAlignment: 'map', rotationAlignment: 'map' }));
    current().pointerDown();
    theMap().emit('mousemove', { lngLat: [5, 6] });
    theMap().emit('mouseup');

    expect(Marker.instances).toHaveLength(1);
    expect(current().setOffset).toHaveBeenCalledWith([0, -10]);
    expect(current().setDraggable).toHaveBeenCalledWith(true);
    expect(current().setPitchAlignment).toHaveBeenCalledWith('map');
    expect(current().setRotationAlignment).toHaveBeenCalledWith('map');
    expect(lv.pushes.map(([event]) => event)).toEqual(['marker:drag_start', 'marker:dragging', 'marker:drag_end']);
    expect(lv.pushes[2][1]).toEqual({ markerId: 'pin', lngLat: [5, 6] });
    expect(current().getElement().contains(el)).toBe(true);
  });

  it('opens its popup on a click on the content, with the tip at the marker\'s offset, and pushes marker:clicked', () => {
    const popup = { id: 'pin-popup', text: 'Truck 7', closeButton: true, closeOnClick: true, focusAfterOpen: true, maxWidth: '240px' };
    const lv = renderLiveView(MAP + marker(dot(), { popup, offset: [0, -8] }));

    document.getElementById('ring')!.click();

    expect(current().popup!.isOpen()).toBe(true);
    expect(current().popup!.options.offset).toEqual([0, -8]);
    expect(lv.pushes).toEqual([['marker:clicked', { markerId: 'pin', lngLat: [1, 2] }]]);
  });

  it('opens its popup at its popup offset, off the content (#125)', () => {
    const popup = { id: 'pin-popup', text: 'Truck 7', closeButton: true, closeOnClick: true, focusAfterOpen: true, maxWidth: '240px', offset: 18 };
    renderLiveView(MAP + marker(dot(), { popup }));

    document.getElementById('ring')!.click();

    expect(current().popup!.isOpen()).toBe(true);
    expect(current().popup!.options.offset).toBe(18);
  });
});

describe('a click in the content', () => {
  it('stays with the marker, as on the default pin: marker:clicked, and no phx-click binding inside', () => {
    const lv = renderLiveView(MAP + marker('<button id="go" phx-click="go">Go</button>'), { bindings: true });

    document.getElementById('go')!.click();

    expect(lv.pushes.map(([event]) => event)).toEqual(['marker:clicked']);
    expect(lv.events).toEqual([]);
  });
});

describe('a slot that comes or goes after mount', () => {
  it('rebuilds the marker with the content, then as the default pin again, its popup open and placed for it', () => {
    const popup = { id: 'pin-popup', text: 'Truck 7', closeButton: true, closeOnClick: true, focusAfterOpen: true, maxWidth: '240px' };
    const lv = renderLiveView(MAP + marker(null, { popup }));
    expect(current().options.element).toBeUndefined();
    expect(current().options.color).toBe('#3FB1CE');
    current().togglePopup();

    lv.render(MAP + marker(dot(), { popup }));
    expect(Marker.instances).toHaveLength(2);
    expect(Marker.instances[0].removed).toBe(true);
    expect(current().getElement().querySelector('#dot')).toBe(document.getElementById('dot'));
    // MapLibre gives a popup without an offset the one of the marker it is first set on.
    expect(current().popup!.options.offset).toEqual([0, 0]);
    expect(current().popup!.isOpen()).toBe(true);

    lv.render(MAP + marker(null, { popup }));
    expect(Marker.instances).toHaveLength(3);
    expect(Marker.instances[1].removed).toBe(true);
    expect(current().options.element).toBeUndefined();
    expect(current().popup!.options.offset).toEqual(MARKER_POPUP_OFFSET);
    expect(current().popup!.isOpen()).toBe(true);
    expect(count('#dot')).toBe(0);
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeMap } from './mocks/maplibre-gl';
import { createEventDispatcher } from '../js/maplibrex/core/event-dispatcher';
import { resetEnvironment } from './helpers';

type Handler = (payload: any) => void;

function setup(mapId = 'overview') {
  const map = new FakeMap();
  const handlers = new Map<string, Handler>();
  const hook: any = {
    handleEvent: (event: string, handler: Handler) => handlers.set(event, handler),
    pushEvent: () => {}
  };
  createEventDispatcher(hook, map as never, mapId, true);
  return { map, send: (event: string, payload: any) => handlers.get(event)!(payload) };
}

// [event, payload, the FakeMap spy it must reach]
const commands: [string, Record<string, unknown>, (m: FakeMap) => unknown][] = [
  ['map:fly_to', { center: [1, 2], zoom: 3 }, (m) => m.flyTo],
  ['map:jump_to', { center: [1, 2], zoom: 3 }, (m) => m.jumpTo],
  ['map:fit_bounds', { bounds: [[0, 0], [1, 1]] }, (m) => m.fitBounds],
  ['map:set_style', { style: 'https://example.test/style.json' }, (m) => m.setStyle],
  ['map:set_bearing', { bearing: 90 }, (m) => m.rotateTo],
  ['map:set_pitch', { pitch: 30 }, (m) => m.setPitch],
  ['map:reset_north', {}, (m) => m.resetNorth],
  ['map:zoom_in', {}, (m) => m.zoomIn],
  ['map:zoom_out', {}, (m) => m.zoomOut]
];

describe('server-pushed map events honour an optional id (#9)', () => {
  afterEach(resetEnvironment);

  describe.each(commands)('%s', (event, payload, spy) => {
    it('is ignored when the id targets another map', () => {
      const { map, send } = setup('overview');
      send(event, { ...payload, id: 'detail' });
      expect(spy(map)).not.toHaveBeenCalled();
    });

    it('is applied when the id matches this map', () => {
      const { map, send } = setup('overview');
      send(event, { ...payload, id: 'overview' });
      expect(spy(map)).toHaveBeenCalledTimes(1);
    });

    it('is applied when no id is given', () => {
      const { map, send } = setup('overview');
      send(event, payload);
      expect(spy(map)).toHaveBeenCalledTimes(1);
    });
  });

  it('does not pass the id on to MapLibre', () => {
    const { map, send } = setup('overview');
    send('map:fly_to', { id: 'overview', center: [1, 2], zoom: 3 });
    expect(map.flyTo.mock.calls[0][0]).not.toHaveProperty('id');
  });
});

// MapLibre treats a key that is present as set: `{ bearing: undefined }` becomes
// NaN in flyTo/jumpTo, and `{ maxZoom: undefined }` in fitBounds.
describe('server-pushed camera commands pass only the options they were given', () => {
  it.each([
    ['map:fly_to', (m: FakeMap) => m.flyTo, 0, ['bearing', 'pitch']],
    ['map:jump_to', (m: FakeMap) => m.jumpTo, 0, ['bearing', 'pitch']]
  ] as const)('%s without bearing or pitch leaves them alone', (event, spy, arg, keys) => {
    const { map, send } = setup();
    send(event, { center: [1, 2], zoom: 3 });
    const options = (spy(map) as any).mock.calls[0][arg];
    for (const key of keys) expect(options, key).not.toHaveProperty(key);
    expect(options).toMatchObject({ center: [1, 2], zoom: 3 });
  });

  it('map:jump_to without a zoom or centre passes neither', () => {
    const { map, send } = setup();
    send('map:jump_to', { bearing: 45 });
    expect(map.jumpTo.mock.calls[0][0]).toEqual({ bearing: 45 });
  });

  it('map:fly_to and map:jump_to still pass a bearing and pitch of 0', () => {
    const { map, send } = setup();
    send('map:fly_to', { center: [1, 2], zoom: 3, bearing: 0, pitch: 0 });
    expect(map.flyTo.mock.calls[0][0]).toMatchObject({ bearing: 0, pitch: 0 });
  });

  it('map:fit_bounds without maxZoom leaves it out', () => {
    const { map, send } = setup();
    send('map:fit_bounds', { bounds: [[0, 0], [1, 1]] });
    expect(map.fitBounds.mock.calls[0][1]).not.toHaveProperty('maxZoom');
  });
});

/** MapLibre's AJAXError: what a request that failed rejects with, and the `error` of its error event. */
class AJAXError extends Error {
  constructor(
    public status: number,
    public statusText: string,
    public url: string
  ) {
    super(`AJAXError: ${statusText} (${status}): ${url}`);
  }
}

// What MapLibre's `error` event carries for each kind of error, in maplibre-gl
// 5 and 6: `sourceId` (with the source's spec and `isSourceLoaded`) for an
// error of a source, `tile` for one of its tiles, an AJAXError for a request
// that failed. Every error of the style, or below it, also carries `style`.
describe('map:error says where the error came from (#167)', () => {
  afterEach(resetEnvironment);

  const STYLE_URL = 'https://tiles.example.com/styles/basic.json?key=SECRET';
  const TILEJSON_URL = 'https://tiles.example.com/basemap.json?key=SECRET';
  const TILE_URL = 'https://tiles.example.com/basemap/3/1/2.pbf?key=SECRET';
  const style = {};
  const source = { type: 'vector', url: TILEJSON_URL };

  /** A map that pushes `map:error`, and the payloads it pushed. */
  function errors() {
    const map = new FakeMap();
    const el = document.createElement('div');
    el.dataset.config = JSON.stringify({ events: ['map:error'] });
    const pushEvent = vi.fn();
    createEventDispatcher({ el, handleEvent: () => {}, pushEvent } as any, map as never, 'overview', true);
    return {
      emit: (event: object) => map.emit('error', { type: 'error', target: map, ...event }),
      pushed: () => pushEvent.mock.calls.map(([event, payload]) => [event, payload])
    };
  }

  it('a style that failed to load: the status and the URL, and no source', () => {
    const { emit, pushed } = errors();
    const error = new AJAXError(401, 'Unauthorized', STYLE_URL);
    emit({ error });
    expect(pushed()).toEqual([
      ['map:error', { mapId: 'overview', type: 'error', error: error.message, status: 401, url: STYLE_URL }]
    ]);
  });

  it('a source whose TileJSON failed to load: its id, the status and the URL, and no tile', () => {
    const { emit, pushed } = errors();
    const error = new AJAXError(500, 'Internal Server Error', TILEJSON_URL);
    emit({ error, style, sourceId: 'basemap', source, isSourceLoaded: true });
    expect(pushed()).toEqual([
      [
        'map:error',
        { mapId: 'overview', type: 'error', error: error.message, sourceId: 'basemap', status: 500, url: TILEJSON_URL }
      ]
    ]);
  });

  it('a tile that failed to load: its source, the status, the URL and its coordinates, not the tile itself', () => {
    const { emit, pushed } = errors();
    const error = new AJAXError(503, 'Service Unavailable', TILE_URL);
    const tile = {
      tileID: { canonical: { z: 3, x: 1, y: 2, key: 97 }, overscaledZ: 4, wrap: 0 },
      state: 'errored',
      uid: 12
    };
    emit({ error, tile, style, sourceId: 'basemap', source, isSourceLoaded: false });
    expect(pushed()).toEqual([
      [
        'map:error',
        {
          mapId: 'overview',
          type: 'error',
          error: error.message,
          sourceId: 'basemap',
          status: 503,
          url: TILE_URL,
          tile: { z: 3, x: 1, y: 2 }
        }
      ]
    ]);
  });

  it('a request that got no response: status 0, as MapLibre gives it', () => {
    const { emit, pushed } = errors();
    const error = new AJAXError(0, 'Failed to fetch', STYLE_URL);
    emit({ error });
    expect(pushed()).toEqual([
      ['map:error', { mapId: 'overview', type: 'error', error: error.message, status: 0, url: STYLE_URL }]
    ]);
  });

  it('an error of a source that is not a request: its id only', () => {
    const { emit, pushed } = errors();
    emit({ error: new Error('Input data is not a valid GeoJSON object.'), style, sourceId: 'places', source });
    expect(pushed()).toEqual([
      ['map:error', { mapId: 'overview', type: 'error', error: 'Input data is not a valid GeoJSON object.', sourceId: 'places' }]
    ]);
  });

  it('an error that says none of it: the payload of 0.6.1', () => {
    const { emit, pushed } = errors();
    emit({ error: new Error('Layer "x" already exists on this map.'), style });
    emit({});
    expect(pushed()).toEqual([
      ['map:error', { mapId: 'overview', type: 'error', error: 'Layer "x" already exists on this map.' }],
      ['map:error', { mapId: 'overview', type: 'error', error: 'Unknown error' }]
    ]);
  });

  it('leaves out a value of the wrong type, rather than pushing it or a null', () => {
    const { emit, pushed } = errors();
    emit({
      error: Object.assign(new Error('Tile failed'), { status: '404', url: 42 }),
      sourceId: 7,
      tile: { tileID: { canonical: { z: 3, x: '1', y: 2 } } }
    });
    emit({ error: Object.assign(new Error('Tile failed'), { status: Number.NaN, url: null }), sourceId: null, tile: null });
    emit({ error: Object.assign(new Error('Tile failed'), { status: Infinity }), tile: { tileID: null } });
    for (const [, payload] of pushed()) {
      expect(payload).toEqual({ mapId: 'overview', type: 'error', error: 'Tile failed' });
      expect(Object.keys(payload as object).sort()).toEqual(['error', 'mapId', 'type']);
    }
    expect(pushed()).toHaveLength(3);
  });
});

describe('cleanup() (#67)', () => {
  afterEach(() => {
    vi.useRealTimers();
    resetEnvironment();
  });

  it('drops the map:moved still waiting for its 150 ms debounce: a map torn down right after a move pushes nothing', () => {
    vi.useFakeTimers();
    const map = new FakeMap();
    const hook: any = { handleEvent: () => {}, pushEvent: vi.fn() };
    const dispatcher = createEventDispatcher(hook, map as never, 'overview', true);

    map.userMove({ center: [2.35, 48.85] });
    vi.advanceTimersByTime(100);
    dispatcher.cleanup();
    vi.advanceTimersByTime(1000);

    expect(hook.pushEvent).not.toHaveBeenCalled();
  });
});

/**
 * The visibility the user chose for the layers of a map (#177, #206),
 * kept in the browser by core/layer-visibility.ts, per map id: what a
 * legend's entries and a layer switcher's overlays read and write.
 *
 * - A choice applies MapLibre's `visibility` to the layer now, and again
 *   whenever the layer is there anew: a layer that arrives after it, a
 *   style change, a replaced source, a layer rendered again, a map rendered
 *   again. A layer component adds its layer with the choice, so it is never
 *   drawn otherwise in between.
 * - The LiveView's `layout` and the choice: the choice stands while the
 *   LiveView gives the layer the same `visibility`; a new `visibility` from
 *   the LiveView replaces it, and the holders are told.
 * - Several holders read and write it, and each is told of a change.
 * - A layer no holder holds any longer gets back what the LiveView, or its
 *   style, gives it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { holdVisibility } from '../js/maplibrex/core/layer-visibility';
import { MapManager } from '../js/maplibrex/core/map-manager';
import { changeStyle } from '../js/maplibrex/core/style-change';
import {
  BackgroundLayerHook,
  CircleLayerHook,
  CustomLayerHook,
  FillExtrusionLayerHook,
  FillLayerHook,
  GeoJSONLayerHook,
  HeatmapLayerHook,
  HillshadeLayerHook,
  LineLayerHook,
  RasterLayerHook,
  SymbolLayerHook,
  TrailHook,
  VectorTileSourceHook
} from '../js/maplibrex/hooks';
import { FakeMap, type StyleSpec } from './mocks/maplibre-gl';
import { type MountedHook, mountHook, registerMap, resetEnvironment } from './helpers';

const STYLEDATA = { type: 'styledata', dataType: 'style' };

/** A basemap with a vector source and two layers of its own, `water` and `roads`. */
function basemap(layout: Record<string, unknown> = {}): StyleSpec {
  return {
    version: 8,
    sources: { base: { type: 'vector', url: 'https://tiles.example.com/base.json' } },
    layers: [
      { id: 'water', type: 'fill', source: 'base', 'source-layer': 'water', layout },
      { id: 'roads', type: 'line', source: 'base', 'source-layer': 'roads' }
    ]
  };
}

/** A map registered under "map" with `style`. */
function mapWith(style: StyleSpec = basemap()): FakeMap {
  const map = registerMap('map');
  map.setStyle(style);
  return map;
}

/** The visibility of layer `id` on `map`, as its layout has it. */
const visibility = (map: FakeMap, id: string) => map.getLayer(id)?.layout?.visibility;

let errors: ReturnType<typeof vi.spyOn>;
let warnings: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('the visibility record, for the layers of the map style', () => {
  it('hides and shows a layer at once, and tells every holder', () => {
    const map = mapWith();
    const told = [vi.fn(), vi.fn()];
    const [legend, switcher] = told.map((onChange) => holdVisibility('map', onChange));
    legend.hold(['water']);
    switcher.hold(['water']);

    legend.choose(['water'], false);

    expect(visibility(map, 'water')).toBe('none');
    expect(legend.visible('water')).toBe(false);
    expect(switcher.visible('water')).toBe(false);
    expect(told[0]).toHaveBeenCalled();
    expect(told[1]).toHaveBeenCalled();

    switcher.choose(['water'], true);

    expect(visibility(map, 'water')).toBe('visible');
    expect(legend.visible('water')).toBe(true);
  });

  it('answers the visibility a layer has without a choice: as its style gives it, shown when not on the map', () => {
    mapWith(basemap({ visibility: 'none' }));
    const holder = holdVisibility('map', () => {});
    holder.hold(['water', 'roads', 'nowhere']);

    expect(holder.visible('water')).toBe(false);
    expect(holder.visible('roads')).toBe(true);
    expect(holder.visible('nowhere')).toBe(true);
    expect(holder.chosen('water')).toBe(false);
  });

  it('keeps a choice for a layer not on the map, silently, and applies it when the layer arrives', () => {
    const map = mapWith();
    const holder = holdVisibility('map', () => {});
    holder.hold(['later']);

    holder.choose(['later'], false);
    expect(holder.visible('later')).toBe(false);

    map.addLayer({ id: 'later', type: 'line', source: 'base', 'source-layer': 'roads' });
    map.emit('styledata', STYLEDATA);

    expect(visibility(map, 'later')).toBe('none');
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('waits for a map rendered after the choice, and for its style', () => {
    const holder = holdVisibility('map', () => {});
    holder.hold(['water']);
    holder.choose(['water'], false);

    const map = registerMap('map', undefined, { loaded: false });
    map.finishStyleLoad(basemap());

    expect(visibility(map, 'water')).toBe('none');
  });

  it('applies the choice to the layer of a new style, after a style change', () => {
    const map = mapWith();
    const holder = holdVisibility('map', () => {});
    holder.hold(['water']);
    holder.choose(['water'], false);

    changeStyle(map as never, { ...basemap(), sources: { base: { type: 'vector', url: 'https://tiles.example.com/other.json' } } });

    expect(map.getLayer('water')).toBeDefined();
    expect(visibility(map, 'water')).toBe('none');
  });

  it('applies the choice on a map rendered again under its id', () => {
    const first = mapWith();
    const holder = holdVisibility('map', () => {});
    holder.hold(['water']);
    holder.choose(['water'], false);

    first.remove();
    MapManager.unregister('map');
    const second = mapWith();

    expect(visibility(second, 'water')).toBe('none');
  });

  it('gives a layer no holder holds any longer the visibility its style gave it', () => {
    const map = mapWith(basemap({ visibility: 'visible' }));
    const legend = holdVisibility('map', () => {});
    const switcher = holdVisibility('map', () => {});
    legend.hold(['water']);
    switcher.hold(['water']);
    legend.choose(['water'], false);

    legend.release();
    expect(visibility(map, 'water')).toBe('none');

    switcher.hold([]);
    expect(visibility(map, 'water')).toBe('visible');
    expect(switcher.chosen('water')).toBe(false);
  });

  it('tells a holder no more once released', () => {
    mapWith();
    const onChange = vi.fn();
    const legend = holdVisibility('map', onChange);
    const switcher = holdVisibility('map', () => {});
    legend.hold(['water']);
    switcher.hold(['water']);
    legend.release();
    onChange.mockClear();

    switcher.choose(['water'], false);

    expect(onChange).not.toHaveBeenCalled();
  });
});

interface LayerCase {
  hook: unknown;
  /** The config its component renders: `layout` given when it has one. */
  config: (layout?: Record<string, unknown>) => Record<string, unknown>;
  /** What the map needs for the layer: its source. */
  prepare?: (map: FakeMap) => void;
  /** Whether its component has a `layout` attribute. */
  layout: boolean;
}

const GEOJSON = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };
const typed = (hook: unknown, type: string, layout = true): [string, LayerCase] => [
  `${type} layer`,
  {
    hook,
    layout,
    config: (given = {}) => ({ id: 'lyr', mapId: 'map', sourceId: 'src', paint: {}, ...(layout ? { layout: given } : {}) }),
    prepare: (map) =>
      map.addSource('src', type === 'hillshade' ? { type: 'raster-dem', url: 'https://dem.example.com/dem.json' } : type === 'raster' ? { type: 'raster', url: 'https://tiles.example.com/r.json' } : GEOJSON)
  }
];

const LAYERS: [string, LayerCase][] = [
  typed(CircleLayerHook, 'circle'),
  typed(LineLayerHook, 'line'),
  typed(FillLayerHook, 'fill'),
  typed(SymbolLayerHook, 'symbol'),
  typed(FillExtrusionLayerHook, 'fill-extrusion'),
  typed(HeatmapLayerHook, 'heatmap', false),
  typed(HillshadeLayerHook, 'hillshade'),
  typed(RasterLayerHook, 'raster'),
  [
    'background layer',
    { hook: BackgroundLayerHook, layout: true, config: (layout = {}) => ({ id: 'lyr', mapId: 'map', paint: {}, layout }) }
  ],
  [
    'geojson_layer',
    {
      hook: GeoJSONLayerHook,
      layout: true,
      config: (layout = {}) => ({
        id: 'lyr',
        mapId: 'map',
        source: GEOJSON,
        layer: { id: 'lyr', type: 'circle', source: 'lyr-source', paint: {}, layout }
      })
    }
  ],
  [
    'trail',
    {
      hook: TrailHook,
      layout: true,
      config: (layout = {}) => ({ id: 'lyr', mapId: 'map', marker: 'truck', maxPoints: 10, paint: {}, layout })
    }
  ],
  [
    'custom_layer',
    {
      hook: CustomLayerHook,
      layout: false,
      config: () => ({
        id: 'lyr',
        mapId: 'map',
        type: 'particle_system',
        vertexShader: 'attribute vec2 a_position; uniform mat4 u_matrix; void main() {}',
        fragmentShader: 'precision mediump float; void main() {}',
        uniforms: {}
      })
    }
  ]
];
const WITH_LAYOUT = LAYERS.filter(([, c]) => c.layout);

/** A map with the case's source, registered, and the case's layer component mounted. */
function mountCase(c: LayerCase, layout?: Record<string, unknown>): { map: FakeMap; layer: MountedHook } {
  const map = registerMap('map');
  c.prepare?.(map);
  const layer = mountHook(c.hook, c.config(layout));
  return { map, layer };
}

describe.each(LAYERS)('a %s and the visibility the user chose', (_name, c) => {
  it('is added with the choice made before it mounted, never drawn otherwise', () => {
    const holder = holdVisibility('map', () => {});
    holder.hold(['lyr']);
    holder.choose(['lyr'], false);

    const { map } = mountCase(c);

    expect(visibility(map, 'lyr')).toBe('none');
    if (c.hook === CustomLayerHook) {
      // A custom layer object has no layout: it is set as the layer is added, before any frame.
      expect(map.styleLog.slice(-2)).toEqual(['addLayer lyr', 'setLayoutProperty lyr']);
    } else {
      expect(map.setLayoutProperty).not.toHaveBeenCalled();
    }
  });

  it('is hidden and shown again by a choice made after it was added', () => {
    const { map } = mountCase(c);
    const holder = holdVisibility('map', () => {});
    holder.hold(['lyr']);

    holder.choose(['lyr'], false);
    expect(visibility(map, 'lyr')).toBe('none');

    holder.choose(['lyr'], true);
    expect(visibility(map, 'lyr')).toBe('visible');
  });

  it('keeps the choice after a style change and on a map rendered again', () => {
    const { map } = mountCase(c);
    const holder = holdVisibility('map', () => {});
    holder.hold(['lyr']);
    holder.choose(['lyr'], false);

    // A basemap switch that keeps the layer's source, as the layer components need it.
    const sources = Object.fromEntries(Object.entries(map.getStyle()!.sources).filter(([id]) => id === 'src'));
    changeStyle(map as never, { version: 8, sources, layers: [] });
    expect(map.getLayer('lyr')).toBeDefined();
    expect(visibility(map, 'lyr')).toBe('none');

    map.remove();
    MapManager.unregister('map');
    const next = registerMap('map');
    c.prepare?.(next);
    next.emit('styledata', STYLEDATA);
    expect(next.getLayer('lyr')).toBeDefined();
    expect(visibility(next, 'lyr')).toBe('none');
    expect(errors).not.toHaveBeenCalled();
  });
});

describe.each(WITH_LAYOUT)('a %s, the choice and the LiveView\'s layout', (_name, c) => {
  it('keeps the choice while the LiveView gives the layer the same visibility, other layout changing', () => {
    const { map, layer } = mountCase(c, { visibility: 'visible' });
    const holder = holdVisibility('map', () => {});
    holder.hold(['lyr']);
    holder.choose(['lyr'], false);

    layer.update(c.config({ visibility: 'visible', 'fill-sort-key': 1 }));
    layer.update(c.config({ 'fill-sort-key': 2 }));

    expect(visibility(map, 'lyr')).toBe('none');
    expect(holder.visible('lyr')).toBe(false);
    expect(holder.chosen('lyr')).toBe(true);
  });

  it('takes a new visibility from the LiveView in place of the choice, and tells the holders', () => {
    const { map, layer } = mountCase(c, { visibility: 'visible' });
    const onChange = vi.fn();
    const holder = holdVisibility('map', onChange);
    holder.hold(['lyr']);
    holder.choose(['lyr'], false);
    onChange.mockClear();

    layer.update(c.config({ visibility: 'none' }));
    holder.choose(['lyr'], true);
    expect(visibility(map, 'lyr')).toBe('visible');

    layer.update(c.config({ visibility: 'visible' }));
    // The same visibility as before the user's choice, but a new statement all the same.
    expect(visibility(map, 'lyr')).toBe('visible');

    onChange.mockClear();
    holder.choose(['lyr'], false);
    layer.update(c.config({ visibility: 'none' }));

    expect(visibility(map, 'lyr')).toBe('none');
    expect(holder.chosen('lyr')).toBe(false);
    expect(holder.visible('lyr')).toBe(false);
    expect(onChange).toHaveBeenCalled();
  });

  it('gives the layer back the LiveView\'s visibility when no holder holds it any longer', () => {
    const { map } = mountCase(c, { visibility: 'visible' });
    const holder = holdVisibility('map', () => {});
    holder.hold(['lyr']);
    holder.choose(['lyr'], false);

    holder.release();

    expect(visibility(map, 'lyr')).toBe('visible');
  });
});

describe('the choice and the layers the library puts back', () => {
  it('stays with a layer over a source that is replaced', () => {
    const map = registerMap('map');
    const config = { id: 'src', mapId: 'map', url: 'https://tiles.example.com/a.json', minzoom: 0, maxzoom: 14, volatile: false };
    const source = mountHook(VectorTileSourceHook, config);
    mountHook(CircleLayerHook, { id: 'lyr', mapId: 'map', sourceId: 'src', sourceLayer: 'points', paint: {}, layout: {} });
    const holder = holdVisibility('map', () => {});
    holder.hold(['lyr']);
    holder.choose(['lyr'], false);
    const before = map.getSource('src');

    // A change MapLibre cannot make to the source in place: a new source, the layers on it put back.
    source.update({ ...config, scheme: 'tms' });

    expect(map.getSource('src')).not.toBe(before);
    expect(visibility(map, 'lyr')).toBe('none');
  });

  it('stays with a layer the component adds again, for a change MapLibre cannot make in place', () => {
    const map = registerMap('map');
    map.addSource('src', GEOJSON);
    map.addSource('other', GEOJSON);
    const layer = mountHook(CircleLayerHook, { id: 'lyr', mapId: 'map', sourceId: 'src', paint: {}, layout: {} });
    const holder = holdVisibility('map', () => {});
    holder.hold(['lyr']);
    holder.choose(['lyr'], false);

    layer.update({ id: 'lyr', mapId: 'map', sourceId: 'other', paint: {}, layout: {} });

    expect(map.getLayer('lyr').source).toBe('other');
    expect(visibility(map, 'lyr')).toBe('none');
  });

  it('a geojson_layer command that gives the layer a new visibility is a new statement too', () => {
    const map = registerMap('map');
    const layer = mountHook(GeoJSONLayerHook, LAYERS[9][1].config({}));
    const holder = holdVisibility('map', () => {});
    holder.hold(['lyr']);
    holder.choose(['lyr'], false);
    const command = (value: string) =>
      layer.pushFromServer('layer:set_layout_property', { layer_id: 'lyr', property: 'visibility', value });

    // The layout gave none, which is `visible`: the same statement, and the choice stands.
    command('visible');
    expect(visibility(map, 'lyr')).toBe('none');
    expect(holder.chosen('lyr')).toBe(true);

    command('none');
    command('visible');

    expect(visibility(map, 'lyr')).toBe('visible');
    expect(holder.chosen('lyr')).toBe(false);
  });
});

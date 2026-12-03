/**
 * The feature state of a layer component over a source it names (#170):
 * `<.circle_layer>`, `<.line_layer>`, `<.fill_layer>`, `<.symbol_layer>`,
 * `<.fill_extrusion_layer>` and `<.heatmap_layer>`, whose paint properties
 * can read it (the MapLibre style specification lists `feature-state` among
 * the expression parameters of their data-driven paint properties).
 *
 * The same attribute and commands as `<.geojson_layer>`'s
 * (core/layer-feature-state.ts): `feature_state`, in `data-feature-state`,
 * parsed only when its text changed; `layer:set_feature_state` and
 * `layer:remove_feature_state`, from the server with the layer's id as
 * `layer_id`, or dispatched to the element as
 * `maplibrex:layer_set_feature_state` and
 * `maplibrex:layer_remove_feature_state`, whose `detail` LiveView's
 * `JS.dispatch` gives the element that ran the command as `dispatcher`
 * (core/dom-commands.ts).
 *
 * The state goes to `sourceId`, and `sourceLayer` for a vector tile source.
 * The source is not the layer's: the keeper (core/source-state-keeper.ts)
 * gives it the state whenever MapLibre holds a new source object for the
 * id, and what was set while it could not take it otherwise. What the layer
 * checks comes from that source on the map, when it is there: a GeoJSON
 * source with `generateId` (`serialize()`) takes no feature state from the
 * layer; a string id that is not a number is drawn only through the
 * source's `promoteId`, a string or, for a vector tile source, a map of
 * source layer => property (the source's `promoteId`).
 *
 * The layer sets and removes only the keys it set: two layers on one source
 * each keep their own, and the same key from both holds whichever set it
 * last. A new `source_id` or `source_layer` takes the state off the source
 * it named and gives it to the new one; a layer removed takes it off.
 */

import type { Map } from 'maplibre-gl';
import type { HookContext } from '../types';
import { listenForCommands, withoutDispatcher } from '../core/dom-commands';
import { type ElementData, readData } from '../core/element-data';
import { FeatureStateTable, type StateTarget } from '../core/feature-state-table';
import { LayerFeatureState } from '../core/layer-feature-state';
import { REMOVE_FEATURE_STATE, SET_FEATURE_STATE, takePushes } from '../core/layer-pushes';
import { SourceStateKeeper } from '../core/source-state-keeper';

/** What the layer's `data-config` says of its source. */
export interface NamedSourceConfig {
  id: string;
  mapId: string;
  sourceId?: string;
  sourceLayer?: string;
}

/** The attribute the components render their `feature_state` in. */
const FEATURE_STATE_ATTRIBUTE = 'data-feature-state';

const targetOf = (config: NamedSourceConfig): StateTarget => ({
  source: config.sourceId ?? '',
  ...(config.sourceLayer ? { sourceLayer: config.sourceLayer } : {})
});

/** Whether `source`, a source object MapLibre holds, numbers its features in the order of the data. */
function numbersFeatures(source: object | undefined): boolean {
  const geojson = source as { type?: unknown; serialize?: () => { generateId?: unknown } | undefined } | undefined;
  return geojson?.type === 'geojson' && typeof geojson.serialize === 'function' && geojson.serialize()?.generateId === true;
}

/** Whether the `promoteId` of a source gives the features of `sourceLayer` their ids. */
function promotes(promoteId: unknown, sourceLayer: string | undefined): boolean {
  if (typeof promoteId === 'string') return true;
  if (typeof promoteId !== 'object' || promoteId === null || sourceLayer === undefined) return false;
  return typeof (promoteId as Record<string, unknown>)[sourceLayer] === 'string';
}

export class NamedSourceFeatureState {
  private config: NamedSourceConfig;
  private attributeData: ElementData;
  private readonly table: FeatureStateTable;
  private readonly state: LayerFeatureState;
  private readonly keeper: SourceStateKeeper;
  private readonly stopCommands: () => void;
  private readonly stopTaking: () => void;
  private destroyed = false;

  /**
   * @param component the component's name, e.g. `fill_layer`, for messages
   */
  constructor(
    private readonly hook: HookContext,
    config: NamedSourceConfig,
    component: string
  ) {
    this.config = config;
    const layerId = config.id;
    this.table = new FeatureStateTable(targetOf(config), () => this.keeper?.mapForWrites());
    this.state = new LayerFeatureState(`<.${component} id="${layerId}">`, layerId, this.table, {
      refusal: () =>
        numbersFeatures(this.keeper?.source())
          ? `its source "${this.config.sourceId}" has generateId, which numbers the features in the order of the ` +
            'data, so that an id does not stay with its feature; give the features ids of their own (an "id", or promoteId)'
          : undefined,
      promoted: () => {
        const source = this.keeper?.source() as { promoteId?: unknown } | undefined;
        return source ? promotes(source.promoteId, this.config.sourceLayer) : undefined;
      },
      advice: 'give its source a promoteId (promote_id on the component that adds it) to address its features by a string id.'
    });
    // Before the keeper, whose first check may come at once.
    this.attributeData = readData(hook.el, FEATURE_STATE_ATTRIBUTE, undefined);
    this.keeper = new SourceStateKeeper(config.mapId, layerId, {
      sourceId: () => this.config.sourceId,
      onNewSource: (map) => this.sourceAdded(map),
      onSameSource: (map) => {
        if (this.table.hasPending()) this.table.flush(map);
      }
    });
    this.state.attribute(this.attributeData.value);

    const apply = { [SET_FEATURE_STATE]: (payload: unknown) => this.state.set(payload), [REMOVE_FEATURE_STATE]: (payload: unknown) => this.state.remove(payload) };
    for (const [event, take] of Object.entries(apply)) {
      hook.handleEvent(event, (payload: any) => {
        if (this.destroyed || payload?.layer_id !== layerId) return;
        take(payload);
      });
    }
    // Dispatched to this element, so meant for this layer whatever their `layer_id`.
    this.stopCommands = listenForCommands(hook.el, {
      'maplibrex:layer_set_feature_state': (detail) => this.state.set(withoutDispatcher(detail)),
      'maplibrex:layer_remove_feature_state': (detail) => this.state.remove(withoutDispatcher(detail))
    });
    this.stopTaking = takePushes(hook.el, layerId, { featureState: true });
  }

  /** The component rendered `config` again, with its attributes. */
  update(config: NamedSourceConfig): void {
    if (this.destroyed) return;
    const previous = this.config;
    if (config.sourceId !== previous.sourceId || config.sourceLayer !== previous.sourceLayer) {
      const map = this.keeper.mapForWrites();
      if (map) this.table.withdraw(map);
      this.table.retarget(targetOf(config));
      this.config = config;
      this.keeper.retarget();
    } else {
      this.config = config;
    }
    const attributeData = readData(this.hook.el, FEATURE_STATE_ATTRIBUTE, undefined, this.attributeData);
    if (attributeData === this.attributeData) return;
    this.attributeData = attributeData;
    this.state.attribute(attributeData.value);
  }

  /** The layer is removed: take the state it set off its source, and stop. */
  destroy(): void {
    if (this.destroyed) return;
    this.stopCommands();
    this.stopTaking();
    const map = this.keeper.mapForWrites();
    if (map) this.table.withdraw(map);
    this.destroyed = true;
    this.keeper.destroy();
  }

  /** MapLibre holds a new source object for the id: give it the state, unless it takes none from the layer. */
  private sourceAdded(map: Map): void {
    if (this.table.ids().length > 0 && this.state.refused('feature state')) return;
    this.state.checkHeld();
    this.table.restore(map);
  }
}

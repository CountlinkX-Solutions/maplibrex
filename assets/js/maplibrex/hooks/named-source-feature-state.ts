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
 * `JS.dispatch` gives `dispatcher` and, blocking, `done`, which are left
 * out (core/dom-commands.ts).
 *
 * The state goes to `sourceId`, and `sourceLayer` for a vector tile source,
 * through the record of that source shared by every layer that sets state
 * on it (core/feature-state-table.ts): the record gives a new source object
 * the value each key shows, and a source that stays what changed while it
 * could not take writes. What the layer checks comes from that source on
 * the map, when it is there: a source that refuses the state
 * (`stateRefusal`: a GeoJSON source with `generateId` or given a source
 * layer, a vector tile source without one); a string id that is not a
 * number, drawn only through the source's `promoteId`; a `promoteId` map
 * that names no property for the layer's source layer, whose features get
 * no id at all.
 *
 * The layer sets and removes only the keys it set. With two layers on one
 * source the value of a key shown is the one set last, and the other's
 * shows again when that one is taken off. A new `source_id` or
 * `source_layer` takes the state off the source it named and gives it to
 * the new one; a layer removed takes it off; both now, or once the map can
 * take writes.
 *
 * Hover (#171). A layer whose features MapLibre reports, all of them but
 * `<.heatmap_layer>`, also takes `hover` in its `data-config`, which lights
 * the feature under the pointer, and the commands `hover` and `unhover`
 * (core/layer-hover.ts), on the same source, and checked against the same
 * rules; a new `source_id` or `source_layer` ends them.
 */

import type { HookContext } from '../types';
import { dispatchedCommand, listenForCommands } from '../core/dom-commands';
import { type ElementData, readData } from '../core/element-data';
import { FeatureStateTable, type StateTarget } from '../core/feature-state-table';
import { LayerFeatureState } from '../core/layer-feature-state';
import { LayerHover } from '../core/layer-hover';
import { hitWidthOf } from '../core/layer-pointer';
import { REMOVE_FEATURE_STATE, SET_FEATURE_STATE, takePushes } from '../core/layer-pushes';

/** What the layer's `data-config` says of its source. */
export interface NamedSourceConfig {
  id: string;
  mapId: string;
  sourceId?: string;
  sourceLayer?: string;
  /** Whether the feature under the pointer has the feature state `hover` (#171). */
  hover?: boolean;
  /** How many pixels around what the layer draws reach the pointer (#173). */
  hitWidth?: number;
}

/** The attribute the components render their `feature_state` in. */
const FEATURE_STATE_ATTRIBUTE = 'data-feature-state';

const targetOf = (config: NamedSourceConfig): StateTarget => ({
  source: config.sourceId ?? '',
  ...(config.sourceLayer ? { sourceLayer: config.sourceLayer } : {})
});

/** What the `promoteId` of a source gives the features of `sourceLayer`: their ids, none at all, or the tile's ("id"). */
function promotion(promoteId: unknown, sourceLayer: string | undefined): 'promoted' | 'none' | 'id' {
  if (typeof promoteId === 'string') return 'promoted';
  if (typeof promoteId !== 'object' || promoteId === null) return 'id';
  // A map names a property per source layer: the features of one it leaves out get no id at all.
  return sourceLayer !== undefined && typeof (promoteId as Record<string, unknown>)[sourceLayer] === 'string'
    ? 'promoted'
    : 'none';
}

export class NamedSourceFeatureState {
  private config: NamedSourceConfig;
  private attributeData: ElementData;
  private readonly table: FeatureStateTable;
  private readonly state: LayerFeatureState;
  /** The hover of a layer whose features MapLibre reports (#171). */
  private readonly hover?: LayerHover;
  private readonly stopCommands: () => void;
  private readonly stopTaking: () => void;
  private destroyed = false;

  /**
   * @param component the component's name, e.g. `fill_layer`, for messages
   * @param hover whether the layer takes hover: MapLibre reports its features
   */
  constructor(
    private readonly hook: HookContext,
    config: NamedSourceConfig,
    component: string,
    hover = false
  ) {
    this.config = config;
    const layerId = config.id;
    const promoteIdOf = () => (this.table.source() as { promoteId?: unknown } | undefined)?.promoteId;
    this.table = new FeatureStateTable(config.mapId, targetOf(config), { sourceAdded: () => this.sourceAdded() });
    this.state = new LayerFeatureState(`<.${component} id="${layerId}">`, layerId, this.table, {
      refusal: () => this.table.sourceRefusal(),
      promoted: () => (this.table.source() ? promotion(promoteIdOf(), this.config.sourceLayer) !== 'id' : undefined),
      idless: () =>
        this.table.source() && promotion(promoteIdOf(), this.config.sourceLayer) === 'none'
          ? `the promoteId of its source "${this.config.sourceId}" names no property for the source layer ` +
            `"${this.config.sourceLayer}", so MapLibre gives the features of that layer no id, and their state is ` +
            `never drawn; name one for "${this.config.sourceLayer}" in the source's promote_id.`
          : undefined,
      advice: 'give its source a promoteId (promote_id on the component that adds it) to address its features by a string id.'
    });
    this.attributeData = readData(hook.el, FEATURE_STATE_ATTRIBUTE, undefined);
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
      'maplibrex:layer_set_feature_state': dispatchedCommand((payload) => this.state.set(payload)),
      'maplibrex:layer_remove_feature_state': dispatchedCommand((payload) => this.state.remove(payload))
    });
    this.stopTaking = takePushes(hook.el, layerId, { featureState: true });
    if (hover) {
      this.hover = new LayerHover(hook, config.mapId, layerId, targetOf(config), {
        component: `<.${component} id="${layerId}">`,
        idAdvice:
          'give the features ids: an "id" that is a number, or a string of one, or a property the promoteId ' +
          'of its source names (promote_id on the component that adds it).',
        checks: this.state
      });
      this.hover.setHitWidth(hitWidthOf(config.hitWidth));
      this.hover.setEnabled(config.hover === true);
    }
  }

  /** The component rendered `config` again, with its attributes. */
  update(config: NamedSourceConfig): void {
    if (this.destroyed) return;
    const previous = this.config;
    this.config = config;
    if (config.sourceId !== previous.sourceId || config.sourceLayer !== previous.sourceLayer) {
      // Off the source it named, now or once the map can take it, and onto this one; a hover ends.
      this.hover?.retarget(targetOf(config));
      this.table.retarget(targetOf(config));
      this.sourceAdded();
    }
    this.hover?.setHitWidth(hitWidthOf(config.hitWidth));
    this.hover?.setEnabled(config.hover === true);
    const attributeData = readData(this.hook.el, FEATURE_STATE_ATTRIBUTE, undefined, this.attributeData);
    if (attributeData === this.attributeData) return;
    this.attributeData = attributeData;
    this.state.attribute(attributeData.value);
  }

  /** The layer is removed: the state it set comes off its source, now or once the map can take it. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stopCommands();
    this.stopTaking();
    this.hover?.destroy();
    this.table.release();
  }

  /** A new source object for the target: say if it takes no state from the layer, or how its ids are found. */
  private sourceAdded(): void {
    if (this.destroyed) return;
    if (this.table.ids().length > 0 && this.state.refused('feature state')) return;
    this.state.checkHeld();
  }
}

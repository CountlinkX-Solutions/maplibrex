/**
 * LayerFeatureState - the feature state a layer component sets (#170): its
 * `feature_state` attribute and its commands, `set_feature_state` and
 * `remove_feature_state`, checked, over the table of the state it sets on
 * its source (core/feature-state-table.ts)
 *
 * What it checks is the layer's own, and comes from its `rules`:
 *
 * - `refusal`: why the layer takes no feature state, if it does not now: its
 *   features are numbered in the order of the data (`generateId`), so an id
 *   does not stay with its feature. The attribute and the commands are then
 *   refused with a log line, and change nothing.
 * - `promoted`: whether the features' ids come from a property of theirs
 *   (`promoteId`), known not to (`false`), or not known yet (`undefined`).
 *   MapLibre draws the state of a feature by its "id" only when that is a
 *   number (core/feature-state-table.ts), so a string id that is not one,
 *   given state while the ids are known not to be promoted, is reported
 *   with a warning: once, until the ids are promoted again.
 * - `idless`: why the features get no id at all, if they do not: a vector
 *   tile source's `promoteId` map that names no property for the layer's
 *   source layer (`FeatureIndex.getId` reads `properties[promoteId[layer]]`).
 *   Their state is held but never drawn: any state given is reported with
 *   a warning, once, until they get ids again.
 *
 * `<.geojson_layer>` knows both from its own config; a layer over a source it
 * names, from that source on the map (core/source-state-keeper.ts).
 */

import { type FeatureStateTable, needsPromoteId, readRemoval, readSetPayload, readStates } from './feature-state-table';
import { REMOVE_FEATURE_STATE, SET_FEATURE_STATE, refuse } from './layer-pushes';

/** What a layer's feature state is checked against. */
export interface FeatureStateRules {
  /** Why the layer takes no feature state now, if it does not. */
  refusal(): string | undefined;
  /** Whether the features' ids come from a property: `false` when known not to, `undefined` when not known. */
  promoted(): boolean | undefined;
  /** Why the features get no id at all, if they do not. */
  idless?(): string | undefined;
  /** How the warning for a string id ends: what to do about it. */
  readonly advice: string;
}

export class LayerFeatureState {
  /** A string id that MapLibre cannot draw state for was reported: once until the ids are promoted again. */
  private warned = false;
  /** Features without ids were reported: once until they get ids again. */
  private warnedIdless = false;

  /**
   * @param component names the layer in the warning, e.g. `<.fill_layer id="regions">`
   */
  constructor(
    private readonly component: string,
    private readonly layerId: string,
    readonly table: FeatureStateTable,
    private readonly rules: FeatureStateRules
  ) {}

  /** The attribute's value, as `data-feature-state` gives it: `undefined` for none. */
  attribute(value: unknown): void {
    if (value === undefined) {
      this.table.setAttribute(undefined);
      return;
    }
    const states = this.refused('feature_state') ? undefined : this.read('feature_state', readStates(value));
    if (!states) return;
    this.checkIds(Object.keys(states));
    this.table.setAttribute(states);
  }

  /** `layer:set_feature_state`, or its DOM event. */
  set(payload: unknown): void {
    const states = this.refused(SET_FEATURE_STATE) ? undefined : this.read(SET_FEATURE_STATE, readSetPayload(payload));
    if (!states) return;
    this.checkIds(Object.keys(states));
    this.table.set(states);
  }

  /** `layer:remove_feature_state`, or its DOM event. */
  remove(payload: unknown): void {
    const removal = this.refused(REMOVE_FEATURE_STATE) ? undefined : this.read(REMOVE_FEATURE_STATE, readRemoval(payload));
    if (removal) this.table.remove(removal.ids, removal.key);
  }

  /**
   * The rules may have changed (a new config, a new source): with the ids
   * promoted, look out for string ids again; known not to be, report a
   * string id the layer holds state for.
   */
  checkHeld(): void {
    const idless = this.rules.idless?.();
    if (idless === undefined) this.warnedIdless = false;
    const promoted = this.rules.promoted();
    if (promoted) this.warned = false;
    if (idless !== undefined || promoted === false) this.checkIds(this.table.ids());
  }

  /** Whether the layer takes no feature state now, said with a log line for `what`. */
  refused(what: string): boolean {
    const reason = this.rules.refusal();
    if (reason === undefined) return false;
    refuse(what, this.layerId, reason);
    return true;
  }

  /** What a reader made of the value `what` gave, or `undefined` for a refusal, which it logs. */
  private read<T>(what: string, read: T | string): T | undefined {
    if (typeof read !== 'string') return read;
    refuse(what, this.layerId, read);
    return undefined;
  }

  /**
   * Warn, once, of an id that gets state MapLibre will not draw
   * (core/feature-state-table.ts): one given state here, or hovered from
   * outside the map (core/layer-hover.ts).
   */
  checkIds(ids: readonly string[]): void {
    if (ids.length === 0) return;
    const idless = this.rules.idless?.();
    if (idless !== undefined) {
      if (!this.warnedIdless) {
        this.warnedIdless = true;
        console.warn(`[MaplibreX] ${this.component}: feature state for "${ids[0]}": ${idless}`);
      }
      return;
    }
    if (this.warned || this.rules.promoted() !== false) return;
    const id = ids.find(needsPromoteId);
    if (id === undefined) return;
    this.warned = true;
    console.warn(
      `[MaplibreX] ${this.component}: feature state for "${id}": MapLibre draws the state of a ` +
        `feature by its "id" only when that is a number; ${this.rules.advice}`
    );
  }
}

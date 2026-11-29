/**
 * Attribution - one attribution control per map (#58)
 *
 * `<.map>` shows MapLibre's attribution control unless its
 * `attribution_control` is false: MapHook adds one itself (the map is
 * created with `attributionControl: false`, so that the hook can remove it
 * again). An `<.attribution_control>` adds another, with its own options and
 * corner. Two would show the same credits twice, so the map and the
 * components offer their control here, per map id, and only one of the
 * offers is shown:
 *
 * - a component's, while there is one: the first offered, so of two
 *   `<.attribution_control>` on one map the one mounted first is shown, and
 *   the next one once it goes (the console says so, once per component);
 * - otherwise the map's own, while the map offers it.
 *
 * Offers are kept by map id, so the order in which the map and the
 * components mount does not matter: a component mounted before its map
 * keeps the map from ever showing its own. Each offer is told to show or
 * hide its control, the one shown before always hidden first.
 */

/** A control offered as a map's attribution control. */
export interface AttributionOffer {
  /** Names the control in console messages, e.g. `attribution control "attr"`. */
  label: string;
  /** Put the control on the map. */
  show(): void;
  /** Take it off the map. */
  hide(): void;
}

interface Offers {
  /** The components' offers, in the order they were made. */
  components: AttributionOffer[];
  /** The map's own, while the map offers it. */
  own?: AttributionOffer;
  /** The offer shown now. */
  shown?: AttributionOffer;
}

const offersByMap = new Map<string, Offers>();

function offersFor(mapId: string): Offers {
  let offers = offersByMap.get(mapId);
  if (!offers) {
    offers = { components: [] };
    offersByMap.set(mapId, offers);
  }
  return offers;
}

/** Show the offer that should be shown on map `mapId`, after hiding the one shown before. */
function settle(mapId: string): void {
  const offers = offersByMap.get(mapId);
  if (!offers) return;
  const wanted = offers.components[0] ?? offers.own;
  if (wanted !== offers.shown) {
    const previous = offers.shown;
    offers.shown = undefined;
    run(previous, 'hide');
    offers.shown = wanted;
    run(wanted, 'show');
  }
  if (!offers.shown && offers.components.length === 0 && !offers.own) offersByMap.delete(mapId);
}

function run(offer: AttributionOffer | undefined, step: 'show' | 'hide'): void {
  if (!offer) return;
  try {
    offer[step]();
  } catch (error) {
    console.error(`[MaplibreX] Error ${step === 'show' ? 'showing' : 'removing'} ${offer.label}:`, error);
  }
}

export const Attribution = {
  /**
   * Offer a component's attribution control for map `mapId`: it is shown
   * instead of the map's own, unless another component offered one first.
   *
   * @returns a function that withdraws the offer, hiding the control if it is shown
   */
  offer(mapId: string, offer: AttributionOffer): () => void {
    const offers = offersFor(mapId);
    const first = offers.components[0];
    if (first) {
      console.warn(
        `[MaplibreX] Map "${mapId}" already shows ${first.label}: ${offer.label} is shown once that one is removed. ` +
          'A map shows one attribution control.'
      );
    }
    offers.components.push(offer);
    settle(mapId);
    return () => {
      const current = offersByMap.get(mapId);
      if (!current) return;
      current.components = current.components.filter((other) => other !== offer);
      settle(mapId);
    };
  },

  /**
   * Offer the map's own attribution control for map `mapId`: it is shown
   * while no component offers one.
   *
   * @returns a function that withdraws the offer, hiding the control if it is shown
   */
  offerOwn(mapId: string, offer: AttributionOffer): () => void {
    const offers = offersFor(mapId);
    offers.own = offer;
    settle(mapId);
    return () => {
      const current = offersByMap.get(mapId);
      if (!current || current.own !== offer) return;
      current.own = undefined;
      settle(mapId);
    };
  },

  /** Forget every offer without showing or hiding anything. Useful in tests. */
  clear(): void {
    offersByMap.clear();
  }
};

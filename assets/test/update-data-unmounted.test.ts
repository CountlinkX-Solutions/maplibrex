/**
 * A `layer:update_data` push for a `<.geojson_layer>` that is not mounted is
 * refused with a log line (#137), from the moment the `maplibrex` bundle is
 * imported: also on a page where no geojson layer has mounted yet. LiveView
 * dispatches every push on `window` as `phx:<event>`, whatever hooks take it.
 */
import { afterEach, expect, it, vi } from 'vitest';
import '../js/maplibrex';

afterEach(() => {
  vi.restoreAllMocks();
});

it('refuses a push for a layer no mounted hook has, with no layer mounted yet', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});

  window.dispatchEvent(new CustomEvent('phx:layer:update_data', { detail: { layer_id: 'fleet', remove: [1] } }));

  expect(error.mock.calls.map((call) => call.join(' '))).toEqual([
    '[MaplibreX] layer:update_data for layer "fleet" refused: no <.geojson_layer> with that id is mounted on the page.'
  ]);
});

// The feature state pushes (#170) are refused the same way.
it('refuses a feature state push for a layer no mounted hook has, or without a layer_id', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});

  window.dispatchEvent(
    new CustomEvent('phx:layer:set_feature_state', { detail: { layer_id: 'fleet', states: { 'V-21': { selected: true } } } })
  );
  window.dispatchEvent(new CustomEvent('phx:layer:remove_feature_state', { detail: { layer_id: 'fleet' } }));
  window.dispatchEvent(new CustomEvent('phx:layer:remove_feature_state', { detail: {} }));

  expect(error.mock.calls.map((call) => call.join(' '))).toEqual([
    '[MaplibreX] layer:set_feature_state for layer "fleet" refused: no <.geojson_layer> with that id is mounted on the page.',
    '[MaplibreX] layer:remove_feature_state for layer "fleet" refused: no <.geojson_layer> with that id is mounted on the page.',
    '[MaplibreX] layer:remove_feature_state refused: its payload has no layer_id, the id of the <.geojson_layer> to update.'
  ]);
});

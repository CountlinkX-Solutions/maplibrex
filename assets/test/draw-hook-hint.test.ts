/**
 * `<.draw>` renders `phx-hook="DrawHook"`, a hook that is not in `MapHooks`:
 * it comes from `maplibrex/draw` (#121). An application that renders a
 * `<.draw>` without adding `DrawHooks` gets no drawing, and LiveView logs
 * only `unknown hook found for "DrawHook"`. LiveView also dispatches that
 * error on `window` as a `phx:live-view:diagnostic` event (1.2.15, the
 * release MaplibreX is tested with); the `maplibrex` bundle listens for it
 * and logs what to add, and where from. It names Terra Draw only in that
 * message: it imports none.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../js/maplibrex';
import { renderLiveView, resetEnvironment } from './helpers';

let error: ReturnType<typeof vi.spyOn>;

/** What MaplibreX logged, as the text of each `console.error` call that is its own. */
const maplibrexErrors = () =>
  error.mock.calls.map(([message]) => String(message)).filter((message) => message.startsWith('[MaplibreX]'));

/** LiveView's diagnostic for an element whose hook it does not have. */
function unknownHook(hookName: string, id: string): CustomEvent {
  const el = document.createElement('div');
  el.id = id;
  el.setAttribute('phx-hook', hookName);
  return new CustomEvent('phx:live-view:diagnostic', {
    detail: {
      version: 1,
      level: 'error',
      code: 'hook.unknown',
      message: `unknown hook found for "${hookName}"`,
      metadata: { el, hookName },
      attribution: 'app'
    }
  });
}

beforeEach(() => {
  resetEnvironment();
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetEnvironment();
});

describe('a <.draw> whose hook the application did not add (#121)', () => {
  it('logs which hook is missing, where it comes from and the lines to add', () => {
    window.dispatchEvent(unknownHook('DrawHook', 'geofences'));

    const [message, ...others] = maplibrexErrors();
    expect(others).toEqual([]);
    expect(message).toContain('<.draw id="geofences">');
    expect(message).toContain('DrawHook');
    expect(message).toContain('import { DrawHooks } from "maplibrex/draw"');
    expect(message).toContain('hooks: {...MapHooks, ...DrawHooks}');
    expect(message).toContain('terra-draw terra-draw-maplibre-gl-adapter');
  });

  it("says nothing of another hook LiveView does not have: the application's own", () => {
    window.dispatchEvent(unknownHook('MyHook', 'thing'));
    window.dispatchEvent(new CustomEvent('phx:live-view:diagnostic', { detail: { code: 'hook.unknown' } }));
    window.dispatchEvent(new CustomEvent('phx:live-view:diagnostic'));

    expect(maplibrexErrors()).toEqual([]);
  });

  it('is logged when LiveView mounts a <.draw> with only MapHooks registered', () => {
    // LiveView looks an unknown hook up with CSS.escape, which jsdom lacks.
    vi.stubGlobal('CSS', { escape: (value: string) => value });
    const view = renderLiveView(
      '<div id="geofences" phx-hook="DrawHook" data-config=\'{"id":"geofences","mapId":"map","mode":null,"modes":["polygon"]}\'></div>'
    );
    expect(view).toBeDefined();

    expect(error).toHaveBeenCalledWith('unknown hook found for "DrawHook"', expect.anything());
    expect(maplibrexErrors()).toEqual([expect.stringContaining('import { DrawHooks } from "maplibrex/draw"')]);
  });
});

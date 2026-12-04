/**
 * The toolbar of `<.draw toolbar>` (#175): a map control with a button for
 * each mode of the component's `modes`, in their order, and one that cancels
 * the shape under way.
 *
 * It is built as MapLibre builds its own controls, so that it looks at home
 * next to them: a `maplibregl-ctrl maplibregl-ctrl-group` element of
 * `<button type="button">`s, stacked, which MapLibre's stylesheet sizes,
 * separates and gives its focus ring, and `maplibrex.css` rounds at the ends
 * and tints when active (`maplibregl-ctrl-active`), as it does
 * `<.control_button>`s. Each button has an icon, an inline SVG drawn in
 * `currentColor`, which `maplibrex.css` makes MapLibre's icon grey, and the
 * label the component gives, as its accessible name (`aria-label`) and
 * tooltip (`title`). A mode's button says whether its mode is the one drawn
 * in with `aria-pressed`; the cancel button is disabled while no shape is
 * under way. Being `<button>`s, they take the focus in the page's order and
 * answer Enter and Space.
 *
 * The toolbar does nothing by itself: a press calls its `actions`, and the
 * drawing (hooks/draw-hook.ts) shows what follows with `render`. It is a
 * control of a `ManagedControl` (core/managed-control.ts), which puts it in
 * its corner, moves it, and puts a new one on a map rendered again: a new
 * toolbar asks for the state to show as it is added.
 */

import type { IControl } from 'maplibre-gl';

import type { ManagedControlConfig } from '../core/managed-control';
import type { DrawModeName } from './modes';

/** What the toolbar shows, from the component's config. */
export interface ToolbarConfig extends ManagedControlConfig {
  /** The modes, a button each, in their order. */
  modes: DrawModeName[];
  /** The label of each button, by mode, and `cancel`. */
  labels: Record<string, string>;
}

/** What the toolbar's buttons say. */
export interface ToolbarState {
  /** The mode drawn in, whose button is pressed; null for none. */
  mode: DrawModeName | null;
  /** Whether a shape is under way, which the cancel button gives up. */
  cancellable: boolean;
}

/** What the toolbar asks of the drawing. */
export interface ToolbarActions {
  /** The button of `mode` was pressed. */
  press(mode: DrawModeName): void;
  /** The cancel button was pressed. */
  cancel(): void;
  /** What to show now. */
  state(): ToolbarState;
}

/** The button that cancels, among the toolbar's buttons. */
const CANCEL = 'cancel';

/**
 * The icons, 24 by 24, drawn in `currentColor` with a 2-pixel stroke: the
 * shape each mode draws, an arrow for the select mode, a cross for cancel.
 */
const ICONS: Record<DrawModeName | typeof CANCEL, string> = {
  polygon: '<path d="M12 3.5 20.5 9.7 17.3 19.5H6.7L3.5 9.7Z"/>',
  rectangle: '<rect x="3.5" y="6.5" width="17" height="11" rx="1"/>',
  circle: '<circle cx="12" cy="12" r="8.5"/>',
  line: '<path d="M3.5 18.5 9 9l5.5 5.5 6-10"/>',
  point: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z"/><circle cx="12" cy="10" r="2.2"/>',
  select: '<path d="M6 3.5 18 13l-5.3.8 3 5.9-2.4 1.2-3-5.9L6 18.5Z"/>',
  cancel: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>'
};

const SVG_NS = 'http://www.w3.org/2000/svg';

/** The icon of `name`, which assistive technology skips: the button's label names it. */
function icon(name: DrawModeName | typeof CANCEL): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (const [attribute, value] of Object.entries({
    viewBox: '0 0 24 24',
    width: '20',
    height: '20',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    focusable: 'false'
  })) {
    svg.setAttribute(attribute, value);
  }
  svg.innerHTML = ICONS[name];
  return svg;
}

export class DrawToolbar implements IControl {
  private container?: HTMLDivElement;
  /** The buttons, by mode, and `cancel`. */
  private buttons = new Map<string, HTMLButtonElement>();

  constructor(
    private config: ToolbarConfig,
    private readonly actions: ToolbarActions
  ) {}

  onAdd(): HTMLElement {
    const container = document.createElement('div');
    container.className = 'maplibregl-ctrl maplibregl-ctrl-group maplibrex-draw-toolbar';
    this.container = container;
    this.build();
    return container;
  }

  onRemove(): void {
    this.container?.remove();
    this.container = undefined;
    this.buttons.clear();
  }

  /** Take a new config: new buttons when the modes or the labels changed, the focus kept on the same one. */
  setConfig(config: ToolbarConfig): void {
    const changed = config.modes.join() !== this.config.modes.join() || !sameLabels(config.labels, this.config.labels);
    this.config = config;
    if (changed && this.container) this.build();
  }

  /**
   * Show `state`: the mode's button pressed, the others not; the cancel
   * button enabled while a shape is under way. The cancel button disabled
   * while it has the focus, as when it is pressed from the keyboard, would
   * leave the focus to the page: it goes to the button of the mode drawn
   * in, or the first mode's, so that the user keeps their place. The focus
   * elsewhere stays where it is.
   */
  render(state: ToolbarState): void {
    for (const [name, button] of this.buttons) {
      if (name === CANCEL) {
        const focused = button === document.activeElement;
        button.disabled = !state.cancellable;
        if (focused && button.disabled) {
          (this.buttons.get(state.mode ?? '') ?? this.buttons.get(this.config.modes[0]))?.focus();
        }
        continue;
      }
      const pressed = name === state.mode;
      button.setAttribute('aria-pressed', String(pressed));
      button.classList.toggle('maplibregl-ctrl-active', pressed);
    }
  }

  private build(): void {
    const container = this.container!;
    const focused = [...this.buttons].find(([, button]) => button === document.activeElement)?.[0];
    this.buttons.clear();
    container.replaceChildren();

    for (const name of [...this.config.modes, CANCEL] as const) {
      const button = document.createElement('button');
      const label = this.config.labels[name] ?? name;
      button.type = 'button';
      button.className = `maplibrex-draw-${name}`;
      button.title = label;
      button.setAttribute('aria-label', label);
      button.appendChild(icon(name));
      button.addEventListener('click', () => {
        if (name === CANCEL) this.actions.cancel();
        else this.actions.press(name);
      });
      container.appendChild(button);
      this.buttons.set(name, button);
    }

    this.render(this.actions.state());
    if (focused) this.buttons.get(focused)?.focus();
  }
}

function sameLabels(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}

/**
 * The control rules in `assets/css/maplibrex.css`, checked through jsdom's
 * cascade, with MapLibre's own control rules (from maplibre-gl.css) in
 * front of them, as an application imports both:
 *
 * - `control_button` components nested in a `control_group` sit in their
 *   own element, so MapLibre's separator between two buttons
 *   (`button + button`) does not reach them; the stylesheet draws it (#38);
 * - a horizontal `control_group` lays its buttons out in a row, with the
 *   separator on the left, and an active `control_button` looks active
 *   (#39), also hovered or pressed, where MapLibre's own hover and press
 *   rules are more specific than the active one;
 * - the buttons at the ends of a control, and a control's only button,
 *   have the control's rounded corners on their side, focused or not, so
 *   that a background or the focus ring stays inside them.
 *
 * jsdom's `getComputedStyle` ignores specificity and cannot hover, so what
 * depends on either is checked with `cascaded()` (css-cascade.ts).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DrawToolbar } from '../js/maplibrex/draw/toolbar';
import { cascaded, selectorsOf, specificity } from './css-cascade';

const CSS = readFileSync(join(__dirname, '../css/maplibrex.css'), 'utf8');

/**
 * MapLibre's own rules for buttons in a control group, as maplibre-gl 5.24
 * and 6.5 write them in `maplibre-gl.css`.
 */
const MAPLIBRE = `
.maplibregl-ctrl-group { border-radius: 4px; background: #fff; }
.maplibregl-ctrl-group button { width: 29px; height: 29px; display: block; padding: 0; outline: none; border: 0; box-sizing: border-box; background-color: transparent; cursor: pointer; }
.maplibregl-ctrl-group button + button { border-top: 1px solid #ddd; }
@media (hover:hover){.maplibregl-ctrl button:not(:disabled):hover{background-color:rgba(0,0,0,.05)}}
.maplibregl-ctrl button:not(:disabled):active{background-color:rgba(0,0,0,.05)}
.maplibregl-ctrl-group button:focus:first-child{border-radius:4px 4px 0 0}
.maplibregl-ctrl-group button:focus:last-child{border-radius:0 0 4px 4px}
.maplibregl-ctrl-group button:focus:only-child{border-radius:inherit}
.maplibregl-ctrl-bottom-left,.maplibregl-ctrl-bottom-right,.maplibregl-ctrl-top-left,.maplibregl-ctrl-top-right{pointer-events:none;position:absolute;z-index:2}
`;

/** The stylesheets of a page that imports both, in the documented order. */
const SHEETS = [MAPLIBRE, CSS];

/** A control_button as the component renders it, shown in place in a group. */
function nested(id: string, active = false): string {
  return `<div id="${id}" class="maplibrex-control-button" style="display: contents;">` +
    `<button id="${id}-button" type="button" class="maplibregl-ctrl-icon ${active ? 'maplibregl-ctrl-active' : ''}">${id}</button></div>`;
}

/** A control_group on the map, as its hook shows it, with `inner` as its slot. */
function group(orientation: string, inner: string): HTMLElement {
  const container = document.createElement('div');
  container.className = `maplibregl-ctrl maplibregl-ctrl-group control-group-${orientation}`;
  container.innerHTML =
    `<div id="g-content" class="maplibrex-control-group maplibrex-control-group-${orientation} control-group-${orientation}" data-maplibrex-control-content>${inner}</div>`;
  document.body.appendChild(container);
  return container.firstElementChild as HTMLElement;
}

const style = (id: string) => getComputedStyle(document.getElementById(id)!);

describe('maplibrex.css: controls', () => {
  beforeEach(() => {
    for (const text of [MAPLIBRE, CSS]) {
      const element = document.createElement('style');
      element.textContent = text;
      document.head.appendChild(element);
    }
  });
  afterEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  });

  it('draws the separator between two control_button components in a vertical group, not above the first (#38)', () => {
    group('vertical', nested('a') + nested('b'));

    expect(style('a-button').borderTopStyle).not.toBe('solid');
    expect(style('b-button').borderTopStyle).toBe('solid');
    expect(style('b-button').borderLeftStyle).not.toBe('solid');
  });

  it('lays a horizontal group out in a row, with the separator on the left (#39)', () => {
    group('horizontal', nested('a') + nested('b') + '<button id="c-button" type="button">c</button><button id="d-button" type="button">d</button>');

    expect(style('g-content').display).toBe('flex');
    expect(style('g-content').flexDirection).toBe('row');
    expect(style('b-button').borderTopStyle).not.toBe('solid');
    expect(style('b-button').borderLeftStyle).toBe('solid');
    expect(style('d-button').borderTopStyle).not.toBe('solid');
    expect(style('d-button').borderLeftStyle).toBe('solid');
  });

  it('leaves a vertical group in a column', () => {
    group('vertical', nested('a') + nested('b'));

    expect(style('g-content').display).not.toBe('flex');
  });

  it('gives an active control_button a look of its own (#39)', () => {
    group('vertical', nested('a') + nested('b', true));

    expect(style('b-button').backgroundColor).not.toBe(style('a-button').backgroundColor);
  });
});

describe('the cascade of css-cascade.ts', () => {
  it('counts specificity as Selectors Level 4 does', () => {
    expect(specificity('.maplibregl-ctrl button:not(:disabled):hover')).toEqual([0, 3, 1]);
    expect(specificity('.maplibregl-ctrl-group button.maplibregl-ctrl-active')).toEqual([0, 2, 1]);
    expect(specificity('.a > b:first-child:not(:only-child)')).toEqual([0, 3, 1]);
    expect(specificity('#a > b::before')).toEqual([1, 0, 2]);
    expect(specificity('a:after')).toEqual([0, 0, 2]);
    expect(specificity(':where(.a, #b) .c')).toEqual([0, 1, 0]);
    expect(specificity(':is(.a, #b) c')).toEqual([1, 0, 1]);
    expect(specificity('[data-x="1"] *')).toEqual([0, 1, 0]);
    expect(selectorsOf('.a, :is(.b, .c) d,e')).toEqual(['.a', ':is(.b, .c) d', 'e']);
  });

  it('lets the more specific rule win over a later one, and !important over both', () => {
    document.body.innerHTML = '<div class="x"><button id="b"></button></div>';
    const button = document.getElementById('b')!;

    expect(cascaded(button, 'color', { sheets: ['.x button { color: red }', 'button { color: blue }'] })).toBe('red');
    expect(cascaded(button, 'color', { sheets: ['.x button { color: red }', 'button { color: blue !important }'] })).toBe('blue');
    expect(cascaded(button, 'color', { sheets: ['button { color: red }', 'button { color: blue }'] })).toBe('blue');
    document.body.innerHTML = '';
  });

  it('matches :hover and :active on the elements given and their ancestors, and @media only when it holds', () => {
    document.body.innerHTML = '<div id="d"><button id="b"></button></div>';
    const button = document.getElementById('b')!;
    const sheets = ['@media (hover: hover) { div:hover button { color: red } }', 'button:active { color: blue }'];

    expect(cascaded(button, 'color', { sheets })).toBeUndefined();
    expect(cascaded(button, 'color', { sheets, hovered: button })).toBeUndefined();
    expect(cascaded(button, 'color', { sheets, hovered: button, media: ['(hover:hover)'] })).toBe('red');
    expect(cascaded(button, 'color', { sheets, pressed: button })).toBe('blue');
    expect(button.hasAttribute('data-cascade-hover')).toBe(false);
    document.body.innerHTML = '';
  });

  it('gives inherit the value of the parent', () => {
    document.body.innerHTML = '<div id="d"><button id="b"></button></div>';
    const button = document.getElementById('b')!;

    expect(cascaded(button, 'border-radius', { sheets: ['div { border-radius: 3px } button { border-radius: inherit }'] })).toBe('3px');
    expect(cascaded(button, 'border-radius', { sheets: ['button { border-radius: inherit }'] })).toBeUndefined();
    expect(cascaded(button, 'border-radius', { sheets: ['div { border-radius: 3px } button { border-radius: inherit }'], keepInherit: true })).toBe('inherit');
    document.body.innerHTML = '';
  });
});

describe('maplibrex.css: an active control button, hovered or pressed (#39)', () => {
  const HOVER = ['(hover:hover)'];
  const background = (id: string, options: { hovered?: boolean; pressed?: boolean; media?: string[] }) => {
    const element = document.getElementById(id)!;
    return cascaded(element, 'background-color', {
      sheets: SHEETS,
      media: options.media ?? HOVER,
      hovered: options.hovered ? element : undefined,
      pressed: options.pressed ? element : undefined
    });
  };

  beforeEach(() => {
    group('vertical', nested('a') + nested('b', true));
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('keeps its tint under the pointer, where MapLibre\'s hover rule is more specific than the active one', () => {
    const hovered = background('b-button', { hovered: true });

    expect(hovered).not.toBe(background('a-button', { hovered: true }));
    expect(hovered).toContain('var(--maplibrex-control-active-background');
  });

  it('takes its hover shade from --maplibrex-control-active-hover-background', () => {
    expect(background('b-button', { hovered: true })).toContain('var(--maplibrex-control-active-hover-background');
    expect(background('b-button', {})).not.toContain('--maplibrex-control-active-hover-background');
  });

  it('keeps its tint while pressed, with a mouse or on a touch screen', () => {
    expect(background('b-button', { hovered: true, pressed: true })).toContain('var(--maplibrex-control-active-background');
    expect(background('b-button', { pressed: true, media: [] })).toContain('var(--maplibrex-control-active-background');
  });

  it('leaves the hover and press of an inactive button to MapLibre', () => {
    expect(background('a-button', { hovered: true })).toBe(background('a-button', { pressed: true, media: [] }));
    expect(background('a-button', { hovered: true })).not.toContain('var(');
  });

  it('is Highlight with forced colors, hovered or pressed too', () => {
    const forced = [...HOVER, '(forced-colors:active)'];

    expect(background('b-button', { media: forced })?.toLowerCase()).toBe('highlight');
    expect(background('b-button', { hovered: true, media: forced })?.toLowerCase()).toBe('highlight');
    expect(background('b-button', { pressed: true, media: forced })?.toLowerCase()).toBe('highlight');
  });
});

describe('maplibrex.css: the corners of the buttons at the ends of a control', () => {
  /** The four corners `value`, a border-radius shorthand, gives, from the top left; square without one. */
  function corners(value: string | undefined): string[] {
    const parts = (value ?? '0').match(/var\([^)]*\)|\S+/g) ?? ['0'];
    const [tl, tr = tl, br = tl, bl = tr] = parts;
    return [tl, tr, br, bl].map((corner) => (corner === '0px' ? '0' : corner));
  }

  /** The corners of the button `id`, as it is and with the focus. */
  function both(id: string): [string[], string[]] {
    const button = document.getElementById(id) as HTMLButtonElement;
    const unfocused = corners(cascaded(button, 'border-radius', { sheets: SHEETS }));
    button.focus();
    expect(document.activeElement).toBe(button);
    const focused = corners(cascaded(button, 'border-radius', { sheets: SHEETS }));
    button.blur();
    return [unfocused, focused];
  }

  /** A control's container on the map, with `inner` in it, and its corner radius. */
  function control(inner: string): string {
    const container = document.createElement('div');
    container.id = 'ctrl';
    container.className = 'maplibregl-ctrl maplibregl-ctrl-group';
    container.innerHTML = inner;
    document.body.appendChild(container);
    return cascaded(container, 'border-radius', { sheets: SHEETS })!;
  }

  const radiusOf = (element: HTMLElement) => cascaded(element, 'border-radius', { sheets: SHEETS })!;
  const square = ['0', '0', '0', '0'];

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('gives a control\'s only button all four corners: a control_button on its own, the terrain control', () => {
    const r = control('<button id="only" type="button" class="maplibregl-ctrl-icon maplibregl-ctrl-active">x</button>');

    expect(both('only')).toEqual([[r, r, r, r], [r, r, r, r]]);
  });

  it('gives the first of stacked buttons the top corners and the last the bottom ones: MapLibre\'s controls', () => {
    const r = control(['in', 'out', 'compass'].map((id) => `<button id="${id}" type="button"></button>`).join(''));

    expect(both('in')).toEqual([[r, r, '0', '0'], [r, r, '0', '0']]);
    expect(both('out')).toEqual([square, square]);
    expect(both('compass')).toEqual([['0', '0', r, r], ['0', '0', r, r]]);
  });

  it('does the same for the control_button components of a vertical control_group', () => {
    const content = group('vertical', nested('a') + nested('b') + nested('c'));
    const r = radiusOf(content.parentElement!);

    expect(both('a-button')).toEqual([[r, r, '0', '0'], [r, r, '0', '0']]);
    expect(both('b-button')).toEqual([square, square]);
    expect(both('c-button')).toEqual([['0', '0', r, r], ['0', '0', r, r]]);
  });

  it('gives the first button of a horizontal control_group the left corners and the last the right ones', () => {
    const content = group('horizontal', nested('a') + nested('b') + '<button id="c-button" type="button">c</button>');
    const r = radiusOf(content.parentElement!);

    expect(both('a-button')).toEqual([[r, '0', '0', r], [r, '0', '0', r]]);
    expect(both('b-button')).toEqual([square, square]);
    expect(both('c-button')).toEqual([['0', r, r, '0'], ['0', r, r, '0']]);
  });

  it('gives the only button of a control_group, nested or not, all four corners', () => {
    const vertical = group('vertical', nested('a'));
    const r = radiusOf(vertical.parentElement!);
    expect(both('a-button')).toEqual([[r, r, r, r], [r, r, r, r]]);

    document.body.innerHTML = '';
    group('horizontal', '<button id="raw" type="button">raw</button>');
    expect(both('raw')).toEqual([[r, r, r, r], [r, r, r, r]]);
  });

  it('rounds the control and its corner buttons with --maplibrex-control-radius', () => {
    const r = control('<button id="only" type="button">x</button>');

    expect(r).toContain('var(--maplibrex-control-radius');
  });
});

describe('maplibrex.css: the toolbar of <.draw toolbar> (#175)', () => {
  /** The toolbar as DrawToolbar builds it, on the page: polygon pressed, select not, cancel disabled. */
  function toolbar(): HTMLElement {
    const control = new DrawToolbar(
      {
        id: 'geo-toolbar',
        mapId: 'map',
        modes: ['polygon', 'select'],
        labels: { polygon: 'Draw a polygon', select: 'Select', cancel: 'Cancel' }
      },
      { press: () => {}, cancel: () => {}, state: () => ({ mode: 'polygon', cancellable: false }) }
    );
    const element = control.onAdd({} as never);
    document.body.appendChild(element);
    return element;
  }

  const buttons = (element: HTMLElement) => [...element.querySelectorAll('button')];

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it("draws its icons in MapLibre's icon grey, which --maplibrex-control-icon-color changes", () => {
    for (const button of buttons(toolbar())) {
      expect(cascaded(button, 'color', { sheets: SHEETS })).toBe('var(--maplibrex-control-icon-color, #333)');
    }
  });

  it('centres each icon in its button, as a block', () => {
    for (const button of buttons(toolbar())) {
      const icon = button.querySelector('svg')!;
      expect(cascaded(icon, 'display', { sheets: SHEETS })).toBe('block');
      expect(cascaded(icon, 'margin', { sheets: SHEETS })).toBe('auto');
    }
  });

  it('dims the icon of the disabled cancel button, as MapLibre dims its own, and no other', () => {
    const [polygon, select, cancel] = buttons(toolbar());

    expect(cancel.disabled).toBe(true);
    expect(cascaded(cancel.querySelector('svg')!, 'opacity', { sheets: SHEETS })).toBe('0.25');
    for (const button of [polygon, select]) expect(cascaded(button.querySelector('svg')!, 'opacity', { sheets: SHEETS })).toBeUndefined();
  });

  it('draws its icons in ButtonText with forced colors, a disabled one in GrayText, the active one in HighlightText', () => {
    const forced = { sheets: SHEETS, media: ['(forced-colors:active)'] };
    const [polygon, select, cancel] = buttons(toolbar());

    expect(cascaded(select, 'color', forced)).toBe('ButtonText');
    expect(cascaded(cancel, 'color', forced)).toBe('GrayText');
    expect(cascaded(polygon, 'color', forced)).toBe('HighlightText');
  });

  it("tints the active mode's button as it does an active control_button, and rounds the buttons at its ends", () => {
    const element = toolbar();
    const [polygon, select, cancel] = buttons(element);
    const background = (button: HTMLElement) => cascaded(button, 'background-color', { sheets: SHEETS });

    expect(background(polygon)).toContain('var(--maplibrex-control-active-background');
    expect(background(select)).toBe('transparent');
    expect(cascaded(polygon, 'border-radius', { sheets: SHEETS })).toContain('0 0');
    expect(cascaded(cancel, 'border-radius', { sheets: SHEETS })).toMatch(/^0 0 /);
  });
});

describe('maplibrex.css: the legend of <.legend> (#177)', () => {
  /**
   * The legend as the component renders it, in its control on the map (a
   * `maplibregl-ctrl`, not a group): collapsible, with each kind of entry.
   */
  function legend(): HTMLElement {
    const control = document.createElement('div');
    control.className = 'maplibregl-ctrl';
    control.innerHTML =
      '<div id="legend-content" class="maplibrex-legend">' +
      '<h2 id="legend-title" class="maplibrex-legend-title"><button type="button" id="toggle" class="maplibrex-legend-toggle" aria-expanded="true" aria-controls="legend-items" data-legend-toggle>' +
      '<span>Fleet</span><svg id="chevron" class="maplibrex-legend-chevron" aria-hidden="true"></svg></button></h2>' +
      '<ul id="legend-items" class="maplibrex-legend-items" role="list" aria-labelledby="legend-title">' +
      '<li id="item" class="maplibrex-legend-item"><span id="swatch" class="maplibrex-legend-swatch" aria-hidden="true">' +
      '<span id="square" class="maplibrex-legend-shape maplibrex-legend-shape-square" style="background-color: #ef4444"></span></span>' +
      '<span class="maplibrex-legend-label">Alert</span></li>' +
      '<li class="maplibrex-legend-item"><span class="maplibrex-legend-swatch" aria-hidden="true">' +
      '<span id="circle" class="maplibrex-legend-shape maplibrex-legend-shape-circle" style="background-color: #22c55e"></span></span>' +
      '<span class="maplibrex-legend-label">Stop</span></li>' +
      '<li class="maplibrex-legend-item"><span class="maplibrex-legend-swatch" aria-hidden="true">' +
      '<span id="line" class="maplibrex-legend-shape maplibrex-legend-shape-line" style="background-color: #22c55e"></span></span>' +
      '<span class="maplibrex-legend-label">On route</span></li>' +
      '<li class="maplibrex-legend-item"><button type="button" id="entry" class="maplibrex-legend-entry" aria-pressed="true" data-legend-layers="[]">' +
      '<span id="entry-swatch" class="maplibrex-legend-swatch" aria-hidden="true"><span class="maplibrex-legend-shape maplibrex-legend-shape-square"></span></span>' +
      '<span id="entry-label" class="maplibrex-legend-label">Zones</span></button></li>' +
      '<li class="maplibrex-legend-item"><span id="custom" class="maplibrex-legend-swatch maplibrex-legend-swatch-custom" aria-hidden="true">' +
      '<img id="icon" src="/truck.png" alt=""></span><span class="maplibrex-legend-label">Vehicle</span></li>' +
      '<li id="gradient" class="maplibrex-legend-gradient"><span class="maplibrex-legend-label">Speed</span>' +
      '<span id="ramp" class="maplibrex-legend-ramp" style="background-image: linear-gradient(to right, #fef3c7, #b91c1c)" aria-hidden="true"></span>' +
      '<span id="range" class="maplibrex-legend-range"><span>0 km/h</span><span>120 km/h</span></span></li>' +
      '</ul></div>';
    document.body.appendChild(control);
    return control.firstElementChild as HTMLElement;
  }

  const css = (id: string, property: string, media: string[] = []) =>
    cascaded(document.getElementById(id)!, property, { sheets: SHEETS, media, keepInherit: true });

  beforeEach(() => {
    legend();
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('is no wider than 240px, nor than the room its hook measures next to the controls of the other side of the map', () => {
    expect(css('legend-content', 'max-width')).toBe('min(240px, var(--maplibrex-legend-room, 240px))');
  });

  it("is a box like MapLibre's control groups: white, with their ring and the controls' rounded corners", () => {
    expect(css('legend-content', 'background')).toBe('var(--maplibrex-legend-background, #fff)');
    expect(css('legend-content', 'color')).toBe('var(--maplibrex-legend-color, #333)');
    expect(css('legend-content', 'border-radius')).toBe('var(--maplibrex-control-radius, 8px)');
    expect(css('legend-content', 'box-shadow')).toBe('0 0 0 2px rgba(0, 0, 0, 0.1)');
    expect(css('legend-content', 'padding')).toBeDefined();
  });

  it("writes its title in the map's font, not as a page's heading", () => {
    // MapLibre's 12px/20px, which `.maplibregl-map` sets.
    expect(css('legend-title', 'font-size')).toBe('inherit');
    expect(css('legend-title', 'line-height')).toBe('inherit');
    expect(css('legend-title', 'margin')).toBe('0 0 4px');
  });

  it('scrolls its list inside the height the hook gives it, not sideways', () => {
    expect(css('legend-items', 'overflow-y')).toBe('auto');
    expect(css('legend-items', 'overflow-x')).toBe('hidden');
  });

  it('lists its entries without bullets or indentation, each a swatch and a label in a row', () => {
    expect(css('legend-items', 'list-style')).toBe('none');
    expect(css('legend-items', 'margin')).toBe('0');
    expect(css('legend-items', 'padding')).toBe('0');
    expect(css('item', 'display')).toBe('flex');
    expect(css('item', 'align-items')).toBe('center');
  });

  it('gives every swatch the same width, so that the labels line up, and keeps its colours with forced colours', () => {
    expect(css('swatch', 'width')).toBe('20px');
    expect(css('swatch', 'forced-color-adjust')).toBe('none');
    expect(css('ramp', 'forced-color-adjust')).toBe('none');
  });

  it('draws a square, a circle and a line', () => {
    expect(css('square', 'border-radius')).toBe('2px');
    expect(css('circle', 'border-radius')).toBe('50%');
    expect(css('square', 'height')).toBe('12px');
    expect(css('circle', 'height')).toBe('12px');
    expect(css('line', 'height')).toBe('4px');
    expect(css('line', 'width')).toBe('18px');
  });

  it("keeps an inner block's image or SVG within the swatch", () => {
    expect(css('icon', 'max-width')).toBe('20px');
    expect(css('icon', 'max-height')).toBe('20px');
  });

  it('draws a gradient as a bar, with its ends under its two ends', () => {
    expect(css('ramp', 'display')).toBe('block');
    expect(css('ramp', 'height')).toBe('10px');
    expect(css('range', 'display')).toBe('flex');
    expect(css('range', 'justify-content')).toBe('space-between');
  });

  it("makes its title button a line of text, not one of MapLibre's 29-pixel icon buttons", () => {
    expect(css('toggle', 'width')).toBe('100%');
    expect(css('toggle', 'font')).toBe('inherit');
    expect(css('toggle', 'background')).toBe('none');
    expect(css('toggle', 'border')).toBe('0');
  });

  it('shows a focus ring on its title button from the keyboard, which forced colours keep', () => {
    const toggle = document.getElementById('toggle')!;
    expect(css('toggle', 'outline')).toBeUndefined();

    toggle.focus();

    expect(css('toggle', 'outline')).toBe('2px solid #0096ff');
  });

  it('turns its chevron while collapsed, at once with reduced motion', () => {
    expect(css('chevron', 'transform')).toBeUndefined();
    expect(css('chevron', 'transition')).toBe('transform 0.2s ease');

    document.getElementById('toggle')!.setAttribute('aria-expanded', 'false');

    expect(css('chevron', 'transform')).toBe('rotate(-90deg)');
    expect(css('chevron', 'transition', ['(prefers-reduced-motion:reduce)'])).toBe('none');
  });

  it("makes an item that hides and shows layers a row like the others, as wide as the legend, a button by its cursor alone", () => {
    expect(css('entry', 'display')).toBe('flex');
    expect(css('entry', 'align-items')).toBe('center');
    expect(css('entry', 'gap')).toBe(css('item', 'gap'));
    expect(css('entry', 'width')).toBe('100%');
    expect(css('entry', 'font')).toBe('inherit');
    expect(css('entry', 'color')).toBe('inherit');
    expect(css('entry', 'background')).toBe('none');
    expect(css('entry', 'border')).toBe('0');
    expect(css('entry', 'text-align')).toBe('left');
    expect(css('entry', 'cursor')).toBe('pointer');
  });

  it('dims an item whose layers are hidden: its swatch most, its label so that it stays readable', () => {
    expect(css('entry-swatch', 'opacity')).toBeUndefined();
    expect(css('entry-label', 'opacity')).toBeUndefined();

    document.getElementById('entry')!.setAttribute('aria-pressed', 'false');

    expect(css('entry-swatch', 'opacity')).toBe('0.35');
    expect(css('entry-label', 'opacity')).toBe('0.75');
  });

  it('shows a focus ring on an item that hides and shows layers, from the keyboard, inside it, where the scrolling list does not cut it', () => {
    expect(css('entry', 'outline')).toBeUndefined();

    document.getElementById('entry')!.focus();

    expect(css('entry', 'outline')).toBe('2px solid #0096ff');
    expect(css('entry', 'outline-offset')).toBe('-2px');
  });

  it('has a border with forced colours, which drop its ring', () => {
    expect(css('legend-content', 'border')).toBeUndefined();
    expect(css('legend-content', 'border', ['(forced-colors:active)'])).toBe('1px solid CanvasText');
  });
});

describe('maplibrex.css: the layer switcher of <.layer_switcher> (#206)', () => {
  /** The switcher as the component renders it, in its control (a group) in the corner `corner` of a map. */
  function switcher(corner = 'top-right'): HTMLElement {
    const cornerElement = document.createElement('div');
    cornerElement.className = `maplibregl-ctrl-${corner}`;
    cornerElement.innerHTML =
      '<div class="maplibregl-ctrl maplibregl-ctrl-group">' +
      '<div id="sw" class="maplibrex-layer-switcher" data-layer-switcher-open="true">' +
      '<button type="button" id="sw-button" class="maplibrex-layer-switcher-button" aria-expanded="true" data-layer-switcher-button><svg id="sw-icon" aria-hidden="true"></svg></button>' +
      '<div id="sw-panel" class="maplibrex-layer-switcher-panel">' +
      '<fieldset id="bases" class="maplibrex-layer-switcher-bases"><label id="base" class="maplibrex-layer-switcher-option"><input id="radio" type="radio" name="sw-base"><span>Streets</span></label></fieldset>' +
      '<fieldset id="group" class="maplibrex-layer-switcher-group"><legend id="heading" class="maplibrex-layer-switcher-heading">' +
      '<label id="heading-option" class="maplibrex-layer-switcher-option"><input type="checkbox" data-layer-switcher-group="Operation"><span>Operation</span></label></legend>' +
      '<label id="member" class="maplibrex-layer-switcher-option"><input type="checkbox" data-layer-switcher-overlay="Zones"><span>Zones</span></label></fieldset>' +
      '<label id="loose" class="maplibrex-layer-switcher-option"><input type="checkbox" data-layer-switcher-overlay="Traffic"><span>Traffic</span></label>' +
      '</div></div></div>';
    document.body.appendChild(cornerElement);
    return document.getElementById('sw')!;
  }

  const css = (id: string, property: string, media: string[] = []) =>
    cascaded(document.getElementById(id)!, property, { sheets: SHEETS, media, keepInherit: true });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('lays its button and panel in a column, on the side of its corner, the panel away from the edge of the map', () => {
    switcher('top-left');
    expect(css('sw', 'display')).toBe('flex');
    expect(css('sw', 'flex-direction')).toBe('column');
    expect(css('sw', 'align-items')).toBe('flex-start');
    document.body.innerHTML = '';

    switcher('top-right');
    expect(css('sw', 'align-items')).toBe('flex-end');
    expect(css('sw', 'flex-direction')).toBe('column');
    document.body.innerHTML = '';

    switcher('bottom-right');
    expect(css('sw', 'align-items')).toBe('flex-end');
    expect(css('sw', 'flex-direction')).toBe('column-reverse');
    document.body.innerHTML = '';

    switcher('bottom-left');
    expect(css('sw', 'align-items')).toBe('flex-start');
    expect(css('sw', 'flex-direction')).toBe('column-reverse');
  });

  it("draws its button as one of MapLibre's icon buttons, its icon in MapLibre's grey, centred", () => {
    switcher();

    expect(css('sw-button', 'width')).toBe('29px');
    expect(css('sw-button', 'height')).toBe('29px');
    expect(css('sw-button', 'color')).toBe('var(--maplibrex-control-icon-color, #333)');
    expect(css('sw-icon', 'display')).toBe('block');
    expect(css('sw-icon', 'margin')).toBe('auto');
  });

  it("rounds its button with the control's corners, also with the focus, which MapLibre's rules square at the bottom", () => {
    switcher();
    const button = document.getElementById('sw-button')!;

    expect(css('sw-button', 'border-radius')).toBe('var(--maplibrex-control-radius, 8px)');
    button.focus();
    expect(css('sw-button', 'border-radius')).toBe('var(--maplibrex-control-radius, 8px)');
  });

  it('scrolls a long panel, in the height the hook gives it, and writes it in the map font, in a colour that can be changed', () => {
    switcher();

    // The room left in the map bounds it (core/control-room.ts): no fixed height of its own.
    expect(css('sw-panel', 'max-height')).toBeUndefined();
    expect(css('sw-panel', 'overflow-y')).toBe('auto');
    expect(css('sw-panel', 'color')).toBe('var(--maplibrex-layer-switcher-color, #333)');
    expect(css('sw-panel', 'display')).toBeUndefined();
  });

  it('draws its fieldsets without a frame, a line under the bases, and each entry a row of its input and label', () => {
    switcher();

    for (const id of ['bases', 'group']) {
      expect(css(id, 'border')).toBe('0');
      expect(css(id, 'margin')).toBe('0');
      expect(css(id, 'padding')).toBe('0');
    }
    expect(css('heading', 'padding')).toBe('0');
    expect(css('bases', 'border-bottom')).toBe('1px solid #ddd');
    expect(css('base', 'display')).toBe('flex');
    expect(css('base', 'align-items')).toBe('center');
    expect(css('base', 'cursor')).toBe('pointer');
  });

  it("indents the overlays of a group under its heading, and not the heading's own checkbox or an overlay without a group", () => {
    switcher();

    expect(css('member', 'padding-left')).toBe('18px');
    expect(css('heading-option', 'padding-left')).toBeUndefined();
    expect(css('loose', 'padding-left')).toBeUndefined();
    expect(css('heading', 'font-weight')).toBe('600');
  });

  it('draws its icon in ButtonText with forced colours', () => {
    switcher();

    expect(css('sw-button', 'color', ['(forced-colors:active)'])).toBe('ButtonText');
  });
});

describe('maplibrex.css: the corner of a layer switcher is drawn above the others (#206)', () => {
  /** A map's control container, as MapLibre builds it, with `switcher` in the top-right corner and a legend bottom-left. */
  function corners(switcher: 'closed' | 'open' | 'none'): void {
    const swatch = switcher === 'none' ? '' :
      `<div class="maplibregl-ctrl maplibregl-ctrl-group"><div class="maplibrex-layer-switcher${switcher === 'open' ? ' maplibrex-layer-switcher-open' : ''}"></div></div>`;
    document.body.innerHTML =
      '<div class="maplibregl-map"><div id="curtain" class="maplibrex-curtain"></div><div class="maplibregl-control-container">' +
      '<div id="top-left" class="maplibregl-ctrl-top-left"></div>' +
      `<div id="top-right" class="maplibregl-ctrl-top-right">${swatch}</div>` +
      '<div id="bottom-left" class="maplibregl-ctrl-bottom-left"><div class="maplibregl-ctrl"><div class="maplibrex-legend"></div></div></div>' +
      '<div id="bottom-right" class="maplibregl-ctrl-bottom-right"></div>' +
      '</div></div>';
  }

  const zIndex = (id: string) => Number(cascaded(document.getElementById(id)!, 'z-index', { sheets: SHEETS }));

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it("leaves the corners at MapLibre's z-index without a switcher", () => {
    corners('none');

    for (const id of ['top-left', 'top-right', 'bottom-left', 'bottom-right']) expect(zIndex(id)).toBe(2);
  });

  it('draws the corner of a switcher above the other corners, so that no control of theirs covers its button', () => {
    corners('closed');

    expect(zIndex('top-right')).toBe(3);
    // A later corner, drawn over it at the same z-index.
    expect(zIndex('bottom-left')).toBe(2);
  });

  it('draws it higher still while its panel is open, a popover above every other control', () => {
    corners('open');

    expect(zIndex('top-right')).toBe(4);
    expect(zIndex('bottom-left')).toBe(2);
  });

  it('keeps the loading curtain above it', () => {
    corners('open');

    expect(zIndex('curtain')).toBeGreaterThan(4);
  });
});

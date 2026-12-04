/**
 * The loading curtain's rules in `assets/css/maplibrex.css` (#57), and what
 * the stylesheet must not do to the application's own styles (#72), checked
 * through jsdom's cascade where jsdom computes the property, and on the text
 * of the stylesheet otherwise (jsdom resolves no `var()`, runs no animation
 * and matches no `@media` query).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const CSS = readFileSync(join(__dirname, '../css/maplibrex.css'), 'utf8');
/** The stylesheet without its comments. */
const RULES = CSS.replace(/\/\*[\s\S]*?\*\//g, '');

/** The bodies of the `@media` blocks whose query is `query`, one after the other. */
function mediaBlock(query: string): string {
  const blocks: string[] = [];
  for (let start = RULES.indexOf(`@media ${query}`); start >= 0; start = RULES.indexOf(`@media ${query}`, start + 1)) {
    blocks.push(blockAt(query, start));
  }
  expect(blocks.length, `@media ${query}`).toBeGreaterThan(0);
  return blocks.join('\n');
}

function blockAt(query: string, start: number): string {
  let depth = 0;
  for (let i = RULES.indexOf('{', start); i < RULES.length; i++) {
    if (RULES[i] === '{') depth++;
    if (RULES[i] === '}' && --depth === 0) return RULES.slice(RULES.indexOf('{', start) + 1, i);
  }
  throw new Error(`unterminated @media ${query}`);
}

/** A map element holding a curtain, as the component renders it, in a document with the stylesheet. */
function curtainIn(mapClass: string): HTMLElement {
  const map = document.createElement('div');
  map.className = mapClass;
  map.innerHTML =
    '<div class="maplibrex-curtain" role="status"><span class="maplibrex-loader" aria-hidden="true"></span>' +
    '<span class="maplibrex-curtain-label">Loading map</span></div>';
  document.body.appendChild(map);
  return map.firstElementChild as HTMLElement;
}

describe('maplibrex.css: the loading curtain (#57)', () => {
  beforeEach(() => {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
  });
  afterEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  });

  it('a hidden curtain is not displayed, although the curtain is a flex box: hidden wins', () => {
    const curtain = curtainIn('h-96');
    expect(getComputedStyle(curtain).display).toBe('flex');

    curtain.hidden = true;

    expect(getComputedStyle(curtain).display).toBe('none');
  });

  it('an inert curtain, fading out, is transparent and lets the pointer through', () => {
    const curtain = curtainIn('maplibrex-map maplibregl-map');
    expect(getComputedStyle(curtain).opacity).toBe('1');

    curtain.setAttribute('inert', '');

    expect(getComputedStyle(curtain).opacity).toBe('0');
    expect(getComputedStyle(curtain).pointerEvents).toBe('none');
  });

  it.each([
    ['set up by MapLibre', 'h-96 maplibregl-map'],
    ['with the default class', 'maplibrex-map']
  ])('in a map element %s, it covers the element, above MapLibre’s control corners (z-index 2)', (_what, mapClass) => {
    const style = getComputedStyle(curtainIn(mapClass));

    expect(style.position).toBe('absolute');
    expect(Number(style.zIndex)).toBeGreaterThan(2);
  });

  it('in a map element with classes of the app only, before MapLibre runs, it stays in the flow: no positioned ancestor needed', () => {
    const style = getComputedStyle(curtainIn('h-96 w-full'));

    expect(style.position).toBe('relative');
    expect(style.height).toBe('100%');
    expect(Number(style.zIndex)).toBeGreaterThan(2);
  });

  it('the label is there for assistive technology only', () => {
    const label = curtainIn('maplibrex-map').querySelector('.maplibrex-curtain-label')!;

    expect(getComputedStyle(label).position).toBe('absolute');
    expect(getComputedStyle(label).overflow).toBe('hidden');
    expect(getComputedStyle(label).width).toBe('1px');
  });
});

describe('maplibrex.css: what applications restyle (#57)', () => {
  const PROPERTIES = ['--maplibrex-curtain-background', '--maplibrex-loader-color', '--maplibrex-curtain-fade'];

  it.each(PROPERTIES)('reads %s with a default and never sets it, so an application sets it anywhere', (property) => {
    expect(RULES).toMatch(new RegExp(`var\\(${property}, [^)]+\\)`));
    expect(RULES).not.toMatch(new RegExp(`${property}\\s*:`));
  });

  it('has no !important', () => {
    expect(RULES).not.toContain('!important');
  });

  it('with prefers-reduced-motion: reduce, the curtain does not fade and the loader does not turn', () => {
    const reduced = mediaBlock('(prefers-reduced-motion: reduce)');

    expect(reduced).toMatch(/\.maplibrex-curtain\s*\{[^}]*transition:\s*none/);
    expect(reduced).toMatch(/\.maplibrex-loader\s*\{[^}]*animation:\s*none/);
  });

  it('keeps the .maplibrex-map.loading rules an application may set itself, as they were but for the keyframes name (#72)', () => {
    expect(RULES).toContain('.maplibrex-map.loading {\n  opacity: 0.7;\n  pointer-events: none;\n}');
    expect(RULES).toContain('.maplibrex-map.loading::after {');
    expect(RULES).toContain('animation: maplibrex-loading-spin 1s linear infinite;');
  });
});

/** Each rule's prelude: a selector list, an at-rule or a keyframe step. */
const PRELUDES = [...RULES.matchAll(/(?<=^|[{}])\s*([^{}]+?)\s*\{/g)].map(([, prelude]) => prelude.trim());
const KEYFRAMES = [...RULES.matchAll(/@keyframes\s+([\w-]+)/g)].map(([, name]) => name);

describe('maplibrex.css: nothing that reaches the application\'s own styles (#72)', () => {
  it('names its keyframes maplibrex-…: keyframes are global, and Tailwind\'s animate-spin has its own "spin"', () => {
    expect(KEYFRAMES.length).toBeGreaterThan(0);
    expect(KEYFRAMES.filter((name) => !name.startsWith('maplibrex-'))).toEqual([]);
  });

  it('animates only with keyframes it defines', () => {
    const used = [...RULES.matchAll(/animation:\s*([\w-]+)/g)].map(([, name]) => name).filter((name) => name !== 'none');

    expect(used.length).toBeGreaterThan(0);
    expect(used.filter((name) => !KEYFRAMES.includes(name))).toEqual([]);
  });

  it('turns the .maplibrex-map.loading spinner about its centre: its keyframes keep the translate that centres it', () => {
    const after = RULES.match(/\.maplibrex-map\.loading::after\s*\{([^}]*)\}/)![1];
    const name = after.match(/animation:\s*([\w-]+)/)![1];
    const frames = RULES.match(new RegExp(`@keyframes ${name}\\s*\\{([\\s\\S]*?\\})\\s*\\}`))![1];

    expect(after).toContain('transform: translate(-50%, -50%);');
    expect(frames).toContain('transform: translate(-50%, -50%) rotate(0deg);');
    expect(frames).toContain('transform: translate(-50%, -50%) rotate(360deg);');
  });

  it('names its custom properties --maplibrex-…', () => {
    const properties = [...RULES.matchAll(/--[\w-]+/g)].map(([name]) => name);

    expect(properties.filter((name) => !name.startsWith('--maplibrex-'))).toEqual([]);
  });

  it('styles no element by its tag alone: every selector starts with a class', () => {
    const selectors = PRELUDES.filter((prelude) => !prelude.startsWith('@') && !/^(from|to|\d+%)$/.test(prelude))
      .flatMap((list) => list.split(','))
      .map((selector) => selector.trim());

    expect(selectors.length).toBeGreaterThan(10);
    expect(selectors.filter((selector) => !selector.startsWith('.'))).toEqual([]);
  });
});

describe('maplibrex.css: the map element MapLibre sets up (#72)', () => {
  beforeEach(() => {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
  });
  afterEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  });

  /** A map element as MapLibre leaves it: its `maplibregl-map` class on the element itself. */
  function mapElement(classes: string): HTMLElement {
    const el = document.createElement('div');
    el.className = `${classes} maplibregl-map`;
    document.body.appendChild(el);
    return el;
  }

  it('has no rule for a maplibregl-map child of the map element, which MapLibre never creates', () => {
    expect(RULES).not.toMatch(/\.maplibrex-map\s*>\s*\.maplibregl-map/);
  });

  it('with the default class, the map element fills its container', () => {
    const style = getComputedStyle(mapElement('maplibrex-map'));

    expect([style.width, style.height]).toEqual(['100%', '100%']);
  });

  it('sizes the map element with .maplibrex-map alone, which an application class of the same weight overrides', () => {
    // jsdom's cascade ignores specificity, so this reads the rules: a rule
    // such as `.maplibrex-map.maplibregl-map { height: 100% }` would beat an
    // application's `h-96` next to the default class in a browser.
    const rules = [...RULES.matchAll(/(?<=^|[{}])\s*([^{}@]+?)\s*\{([^{}]*)\}/g)];
    const sizing = rules
      .filter(([, , body]) => /(^|[;\s])(width|height)\s*:/.test(body))
      .flatMap(([, list]) => list.split(',').map((selector) => selector.trim()))
      // The map element itself, not something in it or one of its pseudo-elements.
      .filter((selector) => /\.(maplibrex|maplibregl)-map(?![\w-])[^\s>+~]*$/.test(selector) && !selector.includes('::'));

    expect(sizing).toEqual(['.maplibrex-map']);
  });
});

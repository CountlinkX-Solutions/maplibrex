/**
 * The loading curtain's rules in `assets/css/maplibrex.css` (#57), checked
 * through jsdom's cascade where jsdom computes the property, and on the text
 * of the stylesheet otherwise (jsdom resolves no `var()`, and matches no
 * `@media` query).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const CSS = readFileSync(join(__dirname, '../css/maplibrex.css'), 'utf8');
/** The stylesheet without its comments. */
const RULES = CSS.replace(/\/\*[\s\S]*?\*\//g, '');

/** The body of the `@media` block whose query is `query`. */
function mediaBlock(query: string): string {
  const start = RULES.indexOf(`@media ${query}`);
  expect(start, `@media ${query}`).toBeGreaterThanOrEqual(0);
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

  it('keeps the .maplibrex-map.loading rules an application may set itself, as they were', () => {
    expect(RULES).toContain('.maplibrex-map.loading {\n  opacity: 0.7;\n  pointer-events: none;\n}');
    expect(RULES).toContain('.maplibrex-map.loading::after {');
    expect(RULES).toContain('animation: spin 1s linear infinite;');
  });
});

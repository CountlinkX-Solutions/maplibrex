/**
 * The focus ring of a cluster drawn as HTML (#194), in
 * `assets/css/maplibrex.css`: a cluster marker that opens with the keyboard
 * (`cluster_expand_on_click`) is focusable, and shows MapLibre's focus
 * colour as a ring around the template's root element, which follows that
 * element's corners (an outline follows `border-radius`), rather than a
 * square around the marker's own element, whatever ring the page gives
 * every `:focus-visible` element. `--maplibrex-cluster-focus-color` and
 * `--maplibrex-cluster-focus-offset` adjust it.
 *
 * jsdom's `getComputedStyle` ignores specificity, so the rules are checked
 * with `cascaded()` (css-cascade.ts).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cascaded } from './css-cascade';

const CSS = readFileSync(join(__dirname, '../css/maplibrex.css'), 'utf8');

/** An application's ring for every focused element, as many pages have, after the library's stylesheet. */
const PAGE = ':focus-visible { outline: 3px dashed red; }';

const SHEETS = [CSS, PAGE];

/**
 * A cluster marker as core/html-clusters.ts builds it, a button, holding `html`: marked
 * `maplibrex-cluster-single-root` when the template's top level is one element, as the hook marks it.
 */
function marker(html = '<div class="cluster" style="border-radius: 50%"><span>40</span></div>', singleRoot = true) {
  const element = document.createElement('div');
  element.className = singleRoot ? 'maplibrex-cluster maplibrex-cluster-single-root' : 'maplibrex-cluster';
  element.tabIndex = 0;
  element.setAttribute('role', 'button');
  element.innerHTML = html;
  document.body.appendChild(element);
  return { element, root: element.firstElementChild as HTMLElement };
}

/** The ring a focused element shows, as the stylesheets give its outline. */
const ringOf = (element: Element) =>
  ['outline-style', 'outline-width', 'outline-color', 'outline-offset'].map((property) => cascaded(element, property, { sheets: SHEETS }));

const RING = ['solid', '2px', 'var(--maplibrex-cluster-focus-color, #0096ff)', 'var(--maplibrex-cluster-focus-offset, 2px)'];

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the focus ring of a cluster marker (#194)', () => {
  it("with one element at the template's top level: drawn around that element, in MapLibre's focus colour, adjustable", () => {
    const { element, root } = marker();
    element.focus();

    expect(ringOf(root)).toEqual(RING);
  });

  it("with one element at the top level: no square around the marker's own box, whatever the page gives :focus-visible", () => {
    const { element } = marker();
    element.focus();

    expect(cascaded(element, 'outline-style', { sheets: SHEETS })).toBe('none');
  });

  it.each([
    ['bare text', 'Cluster'],
    ['text and an element', 'points: <b>40</b>'],
    ['two elements', '<b>40</b><i>3</i>']
  ])("with %s at the template's top level: drawn around the marker's own box, and none inside", (_what, html) => {
    const { element } = marker(html, false);
    element.focus();

    expect(ringOf(element)).toEqual(RING);
    for (const inner of element.querySelectorAll('*')) expect(cascaded(inner, 'outline-style', { sheets: SHEETS })).toBeUndefined();
  });

  it('is not drawn while the marker does not have the focus', () => {
    const one = marker();
    const many = marker('points: <b>40</b>', false);

    expect(cascaded(one.root, 'outline-style', { sheets: SHEETS })).toBeUndefined();
    expect(cascaded(many.element, 'outline-style', { sheets: SHEETS })).toBeUndefined();
  });
});

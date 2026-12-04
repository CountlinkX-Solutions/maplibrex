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

/** A cluster marker as core/html-clusters.ts builds it, a button, with a round template root. */
function marker(): { element: HTMLElement; root: HTMLElement } {
  const element = document.createElement('div');
  element.className = 'maplibrex-cluster';
  element.tabIndex = 0;
  element.setAttribute('role', 'button');
  element.innerHTML = '<div class="cluster" style="border-radius: 50%"><span>40</span></div>';
  document.body.appendChild(element);
  return { element, root: element.querySelector<HTMLElement>('.cluster')! };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the focus ring of a cluster marker (#194)', () => {
  it("is drawn around the template's root element, in MapLibre's focus colour, adjustable", () => {
    const { element, root } = marker();
    element.focus();

    expect(cascaded(root, 'outline-style', { sheets: SHEETS })).toBe('solid');
    expect(cascaded(root, 'outline-width', { sheets: SHEETS })).toBe('2px');
    expect(cascaded(root, 'outline-color', { sheets: SHEETS })).toBe('var(--maplibrex-cluster-focus-color, #0096ff)');
    expect(cascaded(root, 'outline-offset', { sheets: SHEETS })).toBe('var(--maplibrex-cluster-focus-offset, 2px)');
  });

  it("leaves no square around the marker's own element, whatever the page gives :focus-visible", () => {
    const { element } = marker();
    element.focus();

    expect(cascaded(element, 'outline', { sheets: SHEETS })).toBe('none');
  });

  it('is not drawn while the marker does not have the focus', () => {
    const { root } = marker();

    expect(cascaded(root, 'outline-style', { sheets: SHEETS })).toBeUndefined();
  });
});

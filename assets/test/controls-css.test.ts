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
 *   (#39).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const CSS = readFileSync(join(__dirname, '../css/maplibrex.css'), 'utf8');

/** MapLibre's own rules for buttons in a control group (maplibre-gl 5 and 6, `maplibre-gl.css`). */
const MAPLIBRE = `
.maplibregl-ctrl-group { border-radius: 4px; background: #fff; }
.maplibregl-ctrl-group button { width: 29px; height: 29px; display: block; padding: 0; outline: none; border: 0; box-sizing: border-box; background-color: transparent; cursor: pointer; }
.maplibregl-ctrl-group button + button { border-top: 1px solid #ddd; }
`;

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

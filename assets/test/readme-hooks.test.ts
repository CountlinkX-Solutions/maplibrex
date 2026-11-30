/**
 * The README's installation section names the keys `MapHooks` adds to an
 * application's `hooks` (#110), so that a reader can see whether one of
 * their own hooks has the same name, which would silently drop one of the
 * two. The list is checked against the keys of the `MapHooks` the package
 * exports, so it cannot go stale: a hook added, renamed or removed fails
 * here until the README says so. So is the list of the commands a LiveView
 * can push to a map, against those the map hook's dispatcher takes. (What
 * the README says of the Elixir side is checked in test/maplibrex/readme_test.exs.)
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MapHooks } from '../js/maplibrex';
import { createEventDispatcher } from '../js/maplibrex/core/event-dispatcher';
import { FakeMap } from './mocks/maplibre-gl';

const README = readFileSync(join(__dirname, '../../README.md'), 'utf8');

/** The text of the README section that starts with `heading`, up to the next heading of its level or above. */
function section(heading: string): string {
  const start = README.indexOf(`${heading}\n`);
  expect(start, `the README has a "${heading}" heading`).toBeGreaterThanOrEqual(0);
  const rest = README.slice(start + heading.length + 1);
  const end = rest.search(/^#{1,3} /m);
  return end === -1 ? rest : rest.slice(0, end);
}

/** The paragraphs of `text`, each on one line, code blocks left out. */
function paragraphs(text: string): string[] {
  return text
    .replace(/^```[\s\S]*?^```$/gm, '')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim().replace(/\s*\n\s*/g, ' '))
    .filter((paragraph) => paragraph !== '');
}

describe('the README, on registering the hooks (#110)', () => {
  const register = paragraphs(section('### 3. Register the hooks'));
  const lead = register.findIndex((paragraph) => paragraph.startsWith('`MapHooks` adds these keys'));

  it('introduces the list of the keys MapHooks adds', () => {
    expect(lead).toBeGreaterThanOrEqual(0);
  });

  it('lists every key of MapHooks, and no other, in alphabetical order', () => {
    const list = register[lead + 1];
    expect(list, 'the paragraph after the lead is only the list').toMatch(/^`\w+`(, `\w+`)*\.$/);
    const listed = [...list.matchAll(/`(\w+)`/g)].map(([, name]) => name);
    expect(listed).toEqual(Object.keys(MapHooks).sort());
  });

  it('says what a collision does, and that spreading MapHooks last keeps the maps working', () => {
    const collision = register.slice(lead + 2).join(' ');
    expect(collision).toContain('nothing is logged');
    expect(collision).toContain('`...MapHooks` last');
    expect(collision).toContain('no map appears');
  });
});

describe('the README, on the commands pushed from the server', () => {
  it('lists every command the map takes from the LiveView, and no other', () => {
    const [lead] = paragraphs(section('### Commands pushed from the server'));
    expect(lead).toMatch(/^The same commands can be sent from the LiveView process/);
    const listed = [...lead.matchAll(/`(map:\w+)`/g)].map(([, name]) => name);

    const taken: string[] = [];
    const hook: any = { handleEvent: (event: string) => taken.push(event), pushEvent: () => {} };
    createEventDispatcher(hook, new FakeMap() as never, 'map', true);

    expect(listed.sort()).toEqual(taken.filter((event) => event.startsWith('map:')).sort());
  });
});

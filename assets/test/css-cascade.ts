/**
 * The CSS cascade as a browser runs it, for the stylesheet tests.
 *
 * jsdom's `getComputedStyle` orders the rules that match an element by their
 * place in the stylesheets only, not by specificity (jsdom 26,
 * `living/helpers/style-rules.js`): a rule that a more specific one beats in
 * a browser wins there when it comes later. Nor can it hover or press an
 * element. `cascaded()` picks the declaration a browser would: `!important`
 * first, then the highest specificity, then the latest; `:hover` and
 * `:active` match the elements given as hovered and pressed, and their
 * ancestors, as in a browser, and `:focus` the focused element.
 *
 * Limits, enough for the stylesheets tested: inline styles are left out; a
 * shorthand and its longhands are not merged (ask for the property as the
 * sheets write it); an `@media` rule counts only when its condition, written
 * without spaces (`(hover:hover)`), is in `media`; custom properties are not
 * resolved; `:nth-child(... of S)` counts as one pseudo-class; a property
 * no rule sets is undefined, not inherited (`inherit` is followed, unless
 * `keepInherit`).
 */

/** [ids, classes and the like, types and pseudo-elements] */
export type Specificity = [number, number, number];

export interface CascadeOptions {
  /** The stylesheets, in the order the page has them. */
  sheets: readonly string[];
  /** The `@media` conditions that hold, without spaces, e.g. `(hover:hover)`. */
  media?: readonly string[];
  /** The element under the pointer: it and its ancestors match `:hover`. */
  hovered?: Element;
  /** The element being pressed: it and its ancestors match `:active`. */
  pressed?: Element;
  /** Answer `inherit` as it is, instead of the parent's value. */
  keepInherit?: boolean;
}

/** The selectors of a selector list, split at its top-level commas. */
export function selectorsOf(list: string): string[] {
  const selectors: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < list.length; i++) {
    const ch = list[i];
    if (ch === '\\') {
      i++;
    } else if (ch === '(' || ch === '[') {
      depth++;
    } else if (ch === ')' || ch === ']') {
      depth--;
    } else if (ch === ',' && depth === 0) {
      selectors.push(list.slice(start, i).trim());
      start = i + 1;
    }
  }
  selectors.push(list.slice(start).trim());
  return selectors.filter(Boolean);
}

const IDENT = /[\w-]|[^\x00-\x7f]/;

function identEnd(selector: string, i: number): number {
  while (i < selector.length) {
    if (selector[i] === '\\') {
      i += 2;
    } else if (IDENT.test(selector[i])) {
      i++;
    } else {
      break;
    }
  }
  return i;
}

function closingParen(selector: string, open: number): number {
  let depth = 0;
  for (let i = open; i < selector.length; i++) {
    if (selector[i] === '\\') {
      i++;
    } else if (selector[i] === '(') {
      depth++;
    } else if (selector[i] === ')' && --depth === 0) {
      return i;
    }
  }
  throw new SyntaxError(`Unbalanced parenthesis in "${selector}"`);
}

function compare(a: Specificity, b: Specificity): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

function highest(specificities: Specificity[]): Specificity {
  return specificities.reduce<Specificity>((best, s) => (compare(s, best) > 0 ? s : best), [0, 0, 0]);
}

/** Pseudo-elements that may be written with one colon. */
const LEGACY_PSEUDO_ELEMENTS = ['before', 'after', 'first-line', 'first-letter'];

/**
 * The specificity of one selector, not a list (Selectors Level 4, section
 * 17): `:is()`, `:not()` and `:has()` count as their most specific argument,
 * `:where()` as nothing.
 */
export function specificity(selector: string): Specificity {
  const total: Specificity = [0, 0, 0];
  let i = 0;
  while (i < selector.length) {
    const ch = selector[i];
    if (ch === '#') {
      total[0]++;
      i = identEnd(selector, i + 1);
    } else if (ch === '.') {
      total[1]++;
      i = identEnd(selector, i + 1);
    } else if (ch === '[') {
      total[1]++;
      i = selector.indexOf(']', i) + 1;
    } else if (ch === ':' && selector[i + 1] === ':') {
      total[2]++;
      i = identEnd(selector, i + 2);
      if (selector[i] === '(') i = closingParen(selector, i) + 1;
    } else if (ch === ':') {
      const end = identEnd(selector, i + 1);
      const name = selector.slice(i + 1, end).toLowerCase();
      i = end;
      let args: string | undefined;
      if (selector[i] === '(') {
        const close = closingParen(selector, i);
        args = selector.slice(i + 1, close);
        i = close + 1;
      }
      if (name === 'where') continue;
      if (args !== undefined && ['is', 'not', 'has', 'matches'].includes(name)) {
        const [a, b, c] = highest(selectorsOf(args).map(specificity));
        total[0] += a;
        total[1] += b;
        total[2] += c;
      } else if (args === undefined && LEGACY_PSEUDO_ELEMENTS.includes(name)) {
        total[2]++;
      } else {
        total[1]++;
      }
    } else if (ch === '*') {
      i++;
    } else if (ch === '\\' || IDENT.test(ch)) {
      total[2]++;
      i = identEnd(selector, i);
    } else {
      // Whitespace and combinators.
      i++;
    }
  }
  return total;
}

/** The style rules of `rules`, with those of the `@media` rules whose condition holds. */
function* styleRules(rules: CSSRuleList, media: readonly string[]): Generator<CSSStyleRule> {
  for (const rule of Array.from(rules)) {
    const condition = (rule as CSSMediaRule).media;
    if (condition !== undefined) {
      if (media.includes(condition.mediaText.replace(/\s+/g, ''))) yield* styleRules((rule as CSSMediaRule).cssRules, media);
    } else if ((rule as CSSStyleRule).selectorText !== undefined) {
      yield rule as CSSStyleRule;
    }
  }
}

const HOVER = 'data-cascade-hover';
const ACTIVE = 'data-cascade-active';

/** Whether `element` matches `selector`, with `:hover` and `:active` standing for the marks `cascaded` sets. */
function matches(element: Element, selector: string): boolean {
  const marked = selector.replace(/:hover(?![\w-])/g, `[${HOVER}]`).replace(/:active(?![\w-])/g, `[${ACTIVE}]`);
  try {
    return element.matches(marked);
  } catch {
    // A selector jsdom does not know, such as a vendor pseudo-element.
    return false;
  }
}

function mark(element: Element | undefined, name: string): Element[] {
  const marked: Element[] = [];
  for (let e: Element | null | undefined = element; e; e = e.parentElement) {
    e.setAttribute(name, '');
    marked.push(e);
  }
  return marked;
}

interface Declaration {
  important: boolean;
  specificity: Specificity;
  value: string;
}

/**
 * The value of `property` that the cascade of `options.sheets` gives
 * `element`, if any rule sets it; `inherit` is the parent's.
 */
export function cascaded(element: Element, property: string, options: CascadeOptions): string | undefined {
  const value = cascadedHere(element, property, options);
  if (value !== 'inherit' || options.keepInherit) return value;
  return element.parentElement ? cascaded(element.parentElement, property, options) : undefined;
}

function cascadedHere(element: Element, property: string, options: CascadeOptions): string | undefined {
  // jsdom parses a stylesheet only in a document with a browsing context;
  // the parsed sheet outlives its element, which leaves at once.
  const sheets = options.sheets.map((text) => {
    const style = document.createElement('style');
    style.textContent = text;
    document.head.appendChild(style);
    const sheet = style.sheet as CSSStyleSheet;
    style.remove();
    return sheet;
  });

  const hovered = mark(options.hovered, HOVER);
  const pressed = mark(options.pressed, ACTIVE);
  try {
    let winner: Declaration | undefined;
    for (const sheet of sheets) {
      for (const rule of styleRules(sheet.cssRules, options.media ?? [])) {
        const value = rule.style.getPropertyValue(property);
        if (!value) continue;
        const matching = selectorsOf(rule.selectorText).filter((selector) => matches(element, selector));
        if (matching.length === 0) continue;
        const candidate: Declaration = {
          important: rule.style.getPropertyPriority(property) === 'important',
          specificity: highest(matching.map(specificity)),
          value
        };
        // Rules come in order: a later one wins a tie.
        const wins =
          !winner ||
          (candidate.important !== winner.important
            ? candidate.important
            : compare(candidate.specificity, winner.specificity) >= 0);
        if (wins) winner = candidate;
      }
    }
    return winner?.value;
  } finally {
    for (const e of hovered) e.removeAttribute(HOVER);
    for (const e of pressed) e.removeAttribute(ACTIVE);
  }
}

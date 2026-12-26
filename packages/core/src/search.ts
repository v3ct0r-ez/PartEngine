/**
 * Natural-language search-query parser.
 *
 * Turns free text the way an engineer actually types it —
 *   "resistenza 10k 1% 0603", "condensatore 100nF x7r", "buck converter 12V 5A"
 * — into a structured {@link SearchQuery} the API can translate into SQL
 * (category + indexed parameter ranges + FTS on the leftover words).
 *
 * Tokens are classified by *meaning*: a value carrying Ω is a resistance, F a
 * capacitance, H an inductance, V a voltage, A a current, etc. Bare numbers stay
 * as free text unless a category context makes them unambiguous.
 */
import { parseQuantity } from './units.js';

export interface SearchQuery {
  /** Resolved category slug, if a category keyword was recognised. */
  category?: string;
  footprint?: string;
  /** Tolerance percentage, e.g. 1 for "1%". */
  tolerance?: number;
  /** Capacitor dielectric, normalised (C0G, X7R, …). */
  dielectric?: string;
  /** Structured numeric parameters keyed by canonical field key (base-SI magnitude). */
  params: Record<string, number>;
  /** Leftover words to feed to full-text search. */
  text: string[];
}

/** Category keyword synonyms (IT + EN) → canonical slug. */
const CATEGORY_KEYWORDS: Record<string, string> = {
  resistenza: 'resistors',
  resistenze: 'resistors',
  resistor: 'resistors',
  resistors: 'resistors',
  condensatore: 'capacitors',
  condensatori: 'capacitors',
  capacitor: 'capacitors',
  cap: 'capacitors',
  induttore: 'inductors',
  induttanza: 'inductors',
  inductor: 'inductors',
  diodo: 'diodes',
  diode: 'diodes',
  mosfet: 'mosfets',
  bjt: 'bjts',
  transistor: 'bjts',
  regolatore: 'ldo',
  regolatori: 'ldo',
  ldo: 'ldo',
  buck: 'buck_converters',
  boost: 'boost_converters',
  microcontrollore: 'microcontrollers',
  mcu: 'microcontrollers',
  sensore: 'sensors',
  sensor: 'sensors',
  display: 'displays',
  relè: 'relays',
  rele: 'relays',
  relay: 'relays',
  connettore: 'connectors',
  connector: 'connectors',
  led: 'leds',
  neopixel: 'addressable_leds',
  batteria: 'batteries',
  battery: 'batteries',
  fusibile: 'fuses',
  fuse: 'fuses',
  potenziometro: 'potentiometers',
  trasformatore: 'transformers',
  ferrite: 'ferrites',
  triac: 'thyristors',
  scr: 'thyristors',
  diac: 'thyristors',
  tiristore: 'thyristors',
  memoria: 'memories',
  operazionale: 'op_amps',
  opamp: 'op_amps',
  alimentatore: 'acdc_supplies',
  accumulatore: 'batteries',
  morsettiera: 'terminal_blocks',
  morsetto: 'terminal_blocks',
  cavo: 'cables',
  adattatore: 'adapters',
  optoisolatore: 'optocouplers',
  fotoaccoppiatore: 'optocouplers',
  optoaccoppiatore: 'optocouplers',
  interruttore: 'switches',
  pulsante: 'push_buttons',
  motore: 'motors',
  ventola: 'fans',
  dissipatore: 'heatsinks',
  contenitore: 'enclosures',
  distanziale: 'standoffs',
  vite: 'screws',
  viti: 'screws',
  guaina: 'heat_shrink',
  batterie: 'batteries',
  termistore: 'thermistors',
  ntc: 'thermistors',
  varistore: 'varistors',
  mov: 'varistors',
  quarzo: 'crystals',
  cristallo: 'crystals',
  risonatore: 'crystals',
  crystal: 'crystals',
  oscillatore: 'oscillators',
  ponte: 'bridge_rectifiers',
  igbt: 'igbts',
  comparatore: 'comparators',
  timer: 'timers_rtc',
  rtc: 'timers_rtc',
  orologio: 'timers_rtc',
  portabatteria: 'battery_holders',
  portafusibile: 'fuse_holders',
  portafusibili: 'fuse_holders',
  zoccolo: 'ic_sockets',
  antenna: 'antennas',
  encoder: 'encoders',
  joystick: 'encoders',
  buzzer: 'buzzers_speakers',
  cicalino: 'buzzers_speakers',
  altoparlante: 'buzzers_speakers',
};

/** Looking for the first one means looking in the others too: they are all LEDs. */
export const RELATED_CATEGORIES: Record<string, string[]> = { leds: ['addressable_leds'] };

const FOOTPRINTS = new Set([
  '0201', '0402', '0603', '0805', '1206', '1210', '1812', '2010', '2512', '2835', '3528', '5050',
  'sot-23', 'sot23', 'sot-223', 'to-220', 'to-92', 'qfn', 'tqfp', 'soic', 'sod-123',
]);

const DIELECTRICS = new Set(['c0g', 'np0', 'x5r', 'x7r', 'y5v', 'x6s', 'x8r']);

/** SI base unit → canonical parameter field key. */
const UNIT_TO_PARAM: Record<string, string> = {
  'Ω': 'resistance',
  F: 'capacitance',
  H: 'inductance',
  V: 'voltage',
  A: 'current',
  W: 'power',
  Hz: 'frequency',
};

export interface ParseSearchOptions {
  /**
   * Category keywords (lowercased word → category slug) of the live categories,
   * from {@link buildCategoryKeywords}. They replace the built-in ones.
   */
  categoryKeywords?: Record<string, string>;
}

/**
 * Build a keyword→slug map from a list of categories. Each category contributes
 * its slug, its full lowercased name, and each word of the name (so multi-word
 * names like "Buck Converter" still match token-by-token), except the words that
 * several names share ("Moduli wireless", "Moduli DC/DC"). The built-in synonyms
 * are kept only for categories that exist: a deleted one would match nothing.
 * Use the result as `categoryKeywords` in {@link parseSearchQuery}.
 */
export function buildCategoryKeywords(
  categories: ReadonlyArray<{ slug: string; name: string }>,
): Record<string, string> {
  const slugs = new Set(categories.map((c) => c.slug));
  const map: Record<string, string> = Object.fromEntries(
    Object.entries(CATEGORY_KEYWORDS).filter(([, slug]) => slugs.has(slug)),
  );
  const byWord = new Map<string, Set<string>>();
  for (const c of categories) {
    const name = c.name.toLowerCase().trim();
    // "AC/DC" and "(BMS)" both as written and without the punctuation.
    for (const word of [...name.split(/\s+/), ...name.split(/[\s/()]+/)]) {
      if (word.length > 2) byWord.set(word, (byWord.get(word) ?? new Set()).add(c.slug));
    }
  }
  for (const [word, owners] of byWord) if (owners.size === 1 && !(word in map)) map[word] = [...owners][0];
  for (const c of categories) {
    map[c.slug.toLowerCase()] = c.slug;
    const name = c.name.toLowerCase().trim();
    if (name) map[name] = c.slug;
  }
  return map;
}

export function parseSearchQuery(input: string, options: ParseSearchOptions = {}): SearchQuery {
  const query: SearchQuery = { params: {}, text: [] };
  const categoryKeywords = options.categoryKeywords ?? CATEGORY_KEYWORDS;
  const tokens = String(input ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  for (const token of tokens) {
    const lower = token.toLowerCase();

    // Category keyword (built-in + custom)
    if (categoryKeywords[lower]) {
      query.category = categoryKeywords[lower];
      continue;
    }

    // Footprint
    if (FOOTPRINTS.has(lower)) {
      query.footprint = lower;
      continue;
    }

    // Dielectric
    if (DIELECTRICS.has(lower)) {
      query.dielectric = lower.toUpperCase();
      continue;
    }

    // Tolerance, e.g. "1%", "5%"
    const tol = /^([\d.]+)\s*%$/.exec(token);
    if (tol) {
      query.tolerance = parseFloat(tol[1]);
      continue;
    }

    // A value carrying a recognised unit → structured parameter.
    const q = parseQuantity(token);
    if (q && q.unit && UNIT_TO_PARAM[q.unit]) {
      query.params[UNIT_TO_PARAM[q.unit]] = q.magnitude;
      continue;
    }

    // A bare number with a prefix but no unit (e.g. "10k") is ambiguous; if a
    // category is known we can disambiguate to its primary parameter.
    if (q && !q.unit) {
      const primary = primaryParamForCategory(query.category);
      if (primary) {
        query.params[primary] = q.magnitude;
        continue;
      }
    }

    // Anything else feeds full-text search (name, MPN, manufacturer, tags…).
    query.text.push(token);
  }

  return query;
}

function primaryParamForCategory(category?: string): string | undefined {
  switch (category) {
    case 'resistors':
    case 'trimmers':
    case 'potentiometers':
    case 'thermistors':
    case 'resistor_networks':
      return 'resistance';
    case 'capacitors':
      return 'capacitance';
    case 'inductors':
      return 'inductance';
    case 'crystals':
    case 'oscillators':
      return 'frequency';
    default:
      return undefined;
  }
}

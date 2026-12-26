/**
 * Auto-generation of a component's internal code and display name from its
 * category + key parameters. Both are suggestions the user can override.
 */
import { formatEngineering, parseQuantity, takesPrefix } from './units.js';

/** Reference-designator-style prefix per category (fallback derived from slug). */
const CATEGORY_PREFIX: Record<string, string> = {
  resistors: 'R',
  capacitors: 'C',
  inductors: 'L',
  diodes: 'D',
  leds: 'LED',
  mosfets: 'Q',
  bjts: 'Q',
  ldo: 'U',
  buck_converters: 'U',
  boost_converters: 'U',
  microcontrollers: 'IC',
  fpga: 'IC',
  sensors: 'SEN',
  displays: 'DISP',
  relays: 'K',
  connectors: 'J',
  batteries: 'BT',
  fuses: 'F',
};

export function categoryCodePrefix(slug?: string, name?: string): string {
  if (slug && CATEGORY_PREFIX[slug]) return CATEGORY_PREFIX[slug];
  const base = (slug || name || 'P').replace(/[^a-zA-Z0-9]/g, '');
  return (base.slice(0, 3) || 'P').toUpperCase();
}

/**
 * Turn a label into a valid category slug / parameter key: lowercase ASCII
 * letters, digits and "_" ("Relè allo stato solido" → "rele_allo_stato_solido").
 */
export function toIdentifier(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export interface NamingParts {
  categoryName?: string;
  /** Formatted primary value, e.g. "10kΩ" / "100nF". */
  value?: string;
  footprint?: string;
  /** Tolerance percentage (number), e.g. 1 → "1%". */
  tolerance?: number;
  /** Short identifying descriptor, e.g. an LED colour ("Rosso"). */
  color?: string;
}

/** Human name: "LED Rosso 2.7V 0603" / "Resistenza 10kΩ 0603 1%". */
export function generateComponentName(parts: NamingParts): string {
  return [
    parts.categoryName,
    parts.color,
    parts.value,
    parts.footprint,
    parts.tolerance != null ? `${parts.tolerance}%` : undefined,
  ]
    .filter((p) => p != null && String(p).trim() !== '')
    .join(' ')
    .trim();
}

/** Standardised code: "D-ROSSO-2.7V-0603" / "R-10K-0603" (uppercased). */
export function generateInternalCode(parts: {
  prefix: string;
  value?: string;
  footprint?: string;
  color?: string;
}): string {
  const value = parts.value ? parts.value.replace(/[^a-zA-Z0-9.]/g, '').toUpperCase() : '';
  const color = parts.color ? parts.color.replace(/[^a-zA-Z0-9]/g, '').toUpperCase() : '';
  return [parts.prefix, color, value, parts.footprint ? parts.footprint.toUpperCase() : '']
    .filter((p) => p && p.trim() !== '')
    .join('-');
}

/**
 * Code token for a quantity. Codes are uppercased ASCII, so two SI prefixes
 * would otherwise collapse onto each other:
 *  - µ (micro) is non-ASCII and would vanish ("4.7µF" ≡ "4.7F") → written as
 *    "U", the usual electronics convention ("4.7UF");
 *  - m (milli) and M (mega) both become "M". When the unit itself survives in
 *    the code ("20MA", "10MH") mega is not a real-world value, but when the unit
 *    is dropped (Ω) "10mΩ" and "10MΩ" would both read "10M" — so milli is then
 *    spelled as a plain decimal in base units ("0.01"), keeping "10M" = 10 MΩ.
 */
export function quantityCodeToken(magnitude: number, unit: string): string {
  const unitAscii = unit.replace(/[^a-zA-Z]/g, '');
  const eng = takesPrefix(unit) ? formatEngineering(magnitude, '') : String(Number(magnitude.toFixed(3)));
  let body: string;
  if (eng.endsWith('m') && unitAscii === '') {
    body = String(Number(magnitude.toPrecision(6)));
  } else {
    body = eng.replace(/µ$|u$/, 'U');
  }
  // A negative value (e.g. a -5 V regulator) must not collide with +5 V; "-"
  // is the code separator, so the sign is spelled "NEG".
  const sign = body.startsWith('-') ? 'NEG' : '';
  return (sign + body.replace(/^-/, '') + unitAscii).replace(/[^a-zA-Z0-9.]/g, '').toUpperCase();
}

// Construction/secondary fields that aren't part of how you *recognise* a part,
// so they're kept out of the auto name/code to avoid noise.
const NAME_DENYLIST = new Set([
  'mount', 'series', 'technology', 'coil_type', 'viewing_angle', 'frequency_min', 'frequency_max',
  // Transformers: the ratio, the ratings and the inductance are enough.
  'transformer_type', 'primary_current', 'inductance_tolerance', 'leakage_inductance', 'primary_dcr', 'secondary_dcr',
  'working_frequency',
  // MOSFETs and addressable LEDs: details you look up, not what you call them by.
  'vgs_max', 'led_protocol', 'signal_rate', 'body_color',
]);

// Text and plain-number fields that tell two parts apart. Many categories are
// described mostly by these: without them an M3×10 screw and an M4×20 one would
// get the same code, and the second couldn't be saved.
const NAME_TEXT_KEYS = new Set([
  'type', 'family', 'function', 'package', 'form_factor', 'thread', 'length', 'pitch', 'wire_gauge', 'gauge',
  'diameter', 'ratio', 'turns_ratio', 'color', 'material', 'size', 'resolution', 'platform', 'mcu', 'dimensions',
  'thickness', 'width', 'chip', 'connector',
]);
const NAME_NUMBER_SUFFIX: Record<string, string> = {
  pins: ' pin', positions: ' poli', poles: ' poli', conductors: ' fili', channels: ' ch', layers: ' strati',
  cells: ' celle', resolution: ' bit', turns: ' giri', elements: ' res', pulses_per_rev: ' imp', steps_per_rev: ' passi',
};
/** Longer texts are descriptions, not something you recognise a part by. */
const NAME_TEXT_MAX = 30;

export interface NamingFieldMeta {
  key: string;
  type: string; // FieldType from category-fields
  unit?: string | null;
  required?: boolean;
}

/**
 * Build the display name and internal code from a category's *recognition*
 * parameters — data-driven, so it generalises to every category (and custom
 * ones). Walking the fields in their defined order it includes, for every
 * parameter the user actually filled in:
 *   - all quantities, engineering-formatted (e.g. capacitance AND voltage AND
 *     current — not just the primary one), so ratings like a capacitor's
 *     voltage appear in the name;
 *   - percentage quantities such as tolerance, shown as "1%" in the name and
 *     "1PCT" in the code — so two otherwise-identical parts that differ only by
 *     tolerance get *distinct* codes;
 *   - every identifying ENUM (e.g. colour, dielectric, channel, footprint),
 *     except construction and secondary details (NAME_DENYLIST);
 *   - the text and plain numbers that identify a part (package, thread, length,
 *     number of pins…), and any the category marks as required — so an admin
 *     decides it for custom categories too.
 * The code therefore reflects every set recognition parameter, guaranteeing
 * that components with different specs never collide on the same code.
 * e.g. a capacitor → "Condensatore 100nF 25V 10% X7R 0603",
 * code "C-100NF-25V-10PCT-X7R-0603".
 */
export function composeNaming(opts: {
  categoryName?: string;
  prefix: string;
  fields: readonly NamingFieldMeta[];
  params: Record<string, unknown>;
}): { name: string; code: string } {
  const { categoryName, prefix, fields, params } = opts;
  const nameParts: string[] = [];
  const codeParts: string[] = [];
  const compact = (s: string, keepDot = false) =>
    s.replace(keepDot ? /[^a-zA-Z0-9.]/g : /[^a-zA-Z0-9]/g, '').toUpperCase();
  // Between digits a separator matters: "2.54" ≠ "254", "2:1" ≠ "21".
  const compactText = (s: string) =>
    s.replace(/(\d),(?=\d)/g, '$1.').replace(/(\d)[^a-zA-Z0-9.]+(?=\d)/g, '$1X').replace(/[^a-zA-Z0-9.]/g, '').toUpperCase();

  for (const f of fields) {
    const raw = params[f.key];
    if (NAME_DENYLIST.has(f.key)) continue;
    if (raw == null || String(raw).trim() === '') continue;

    if (f.type === 'QUANTITY' && f.unit && f.unit !== '%') {
      const q = parseQuantity(String(raw), f.unit);
      const finite = !!q && Number.isFinite(q.magnitude);
      const token = finite ? formatEngineering(q!.magnitude, f.unit) : String(raw);
      nameParts.push(token);
      codeParts.push(finite ? quantityCodeToken(q!.magnitude, f.unit) : compact(token, true));
    } else if (f.type === 'QUANTITY' && f.unit === '%') {
      const n = parseQuantity(String(raw), '%')?.magnitude;
      if (n !== undefined && Number.isFinite(n)) {
        nameParts.push(`${n}%`);
        codeParts.push(compact(`${n}PCT`, true)); // also in the code: distinct tolerances ⇒ distinct codes
      }
    } else if (f.type === 'ENUM') {
      const token = String(raw);
      nameParts.push(token);
      codeParts.push(compact(token));
    } else if (f.type === 'STRING' && f.key === 'package') {
      const token = String(raw).trim();
      nameParts.push(token);
      codeParts.push(compact(token));
    } else if (f.type === 'STRING' && (f.required || NAME_TEXT_KEYS.has(f.key))) {
      const token = String(raw).trim();
      if (token.length > NAME_TEXT_MAX) continue;
      nameParts.push(token);
      codeParts.push(compactText(token));
    } else if (f.type === 'NUMBER' && (f.required || f.key in NAME_NUMBER_SUFFIX)) {
      const token = `${String(raw).trim()}${NAME_NUMBER_SUFFIX[f.key] ?? ''}`;
      nameParts.push(token);
      codeParts.push(compactText(token));
    }
  }

  const name = [categoryName, ...nameParts].filter((p) => p && String(p).trim() !== '').join(' ').trim();
  const code = [prefix, ...codeParts].filter((p) => p && p.trim() !== '').join('-');
  return { name, code };
}

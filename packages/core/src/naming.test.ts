import { describe, expect, it } from 'vitest';
import {
  categoryCodePrefix,
  composeNaming,
  generateComponentName,
  generateInternalCode,
  quantityCodeToken,
  toIdentifier,
} from './naming.js';
import { taxonomyLeaves } from './taxonomy.js';

describe('categoryCodePrefix', () => {
  it('uses known prefixes, falls back to slug', () => {
    expect(categoryCodePrefix('resistors')).toBe('R');
    expect(categoryCodePrefix('capacitors')).toBe('C');
    expect(categoryCodePrefix('crystals', 'Quarzi')).toBe('CRY');
    expect(categoryCodePrefix(undefined, 'Relè')).toBe('REL');
  });
});

describe('generateComponentName', () => {
  it('joins category + value + footprint + tolerance', () => {
    expect(
      generateComponentName({ categoryName: 'Resistenza', value: '10kΩ', footprint: '0603', tolerance: 1 }),
    ).toBe('Resistenza 10kΩ 0603 1%');
  });
  it('omits missing parts', () => {
    expect(generateComponentName({ categoryName: 'Condensatore', value: '100nF' })).toBe('Condensatore 100nF');
  });
  it('includes the colour descriptor right after the category (LED)', () => {
    expect(
      generateComponentName({ categoryName: 'LED', color: 'Rosso', value: '2.7V', footprint: '0603' }),
    ).toBe('LED Rosso 2.7V 0603');
  });
});

describe('generateInternalCode', () => {
  it('builds a standardised code', () => {
    expect(generateInternalCode({ prefix: 'R', value: '10kΩ', footprint: '0603' })).toBe('R-10K-0603');
    expect(generateInternalCode({ prefix: 'C', value: '100nF' })).toBe('C-100NF');
  });
  it('includes the colour when present', () => {
    expect(generateInternalCode({ prefix: 'D', color: 'Rosso', value: '2.7V', footprint: '0603' })).toBe('D-ROSSO-2.7V-0603');
  });
});

describe('composeNaming', () => {
  const led = [
    { key: 'color', type: 'ENUM' },
    { key: 'vf', type: 'QUANTITY', unit: 'V' },
    { key: 'if_forward', type: 'QUANTITY', unit: 'A' },
    { key: 'mount', type: 'ENUM' },
    { key: 'footprint', type: 'ENUM' },
  ];
  it('includes every set quantity of an LED (colour + Vf + If + footprint)', () => {
    const r = composeNaming({ categoryName: 'LED', prefix: 'D', fields: led, params: { color: 'Rosso', vf: '2.7', footprint: '0603', if_forward: '0.02', mount: 'SMD' } });
    expect(r.name).toBe('LED Rosso 2.7V 20mA 0603'); // construction mount excluded, ratings kept
    expect(r.code).toBe('D-ROSSO-2.7V-20MA-0603');
  });

  const resistor = [
    { key: 'resistance', type: 'QUANTITY', unit: 'Ω' },
    { key: 'tolerance', type: 'QUANTITY', unit: '%' },
    { key: 'technology', type: 'ENUM' },
    { key: 'footprint', type: 'ENUM' },
    { key: 'series', type: 'ENUM' },
  ];
  it('keeps construction enums (technology/series) out but puts tolerance in name AND code', () => {
    const r = composeNaming({ categoryName: 'Resistenze', prefix: 'R', fields: resistor, params: { resistance: '10k', tolerance: '1', technology: 'Thick Film', footprint: '0603', series: 'E24' } });
    expect(r.name).toBe('Resistenze 10kΩ 1% 0603');
    expect(r.code).toBe('R-10K-1PCT-0603'); // tolerance encoded; technology/series stay out
  });

  it('gives two resistors that differ only by tolerance distinct codes', () => {
    const params = (tol: string) => ({ resistance: '10k', tolerance: tol, footprint: '0603' });
    const a = composeNaming({ categoryName: 'Resistenze', prefix: 'R', fields: resistor, params: params('1') });
    const b = composeNaming({ categoryName: 'Resistenze', prefix: 'R', fields: resistor, params: params('5') });
    expect(a.code).toBe('R-10K-1PCT-0603');
    expect(b.code).toBe('R-10K-5PCT-0603');
    expect(a.code).not.toBe(b.code);
  });

  const capacitor = [
    { key: 'capacitance', type: 'QUANTITY', unit: 'F' },
    { key: 'voltage', type: 'QUANTITY', unit: 'V' },
    { key: 'tolerance', type: 'QUANTITY', unit: '%' },
    { key: 'dielectric', type: 'ENUM' },
    { key: 'footprint', type: 'ENUM' },
  ];
  it('includes the voltage rating of a capacitor in name and code', () => {
    const r = composeNaming({ categoryName: 'Condensatore', prefix: 'C', fields: capacitor, params: { capacitance: '100n', voltage: '25', tolerance: '10', dielectric: 'X7R', footprint: '0603' } });
    expect(r.name).toBe('Condensatore 100nF 25V 10% X7R 0603');
    expect(r.code).toBe('C-100NF-25V-10PCT-X7R-0603');
  });

  it('uses the package string as the footprint equivalent (ICs)', () => {
    const fields = [
      { key: 'channel', type: 'ENUM' },
      { key: 'vds', type: 'QUANTITY', unit: 'V' },
      { key: 'package', type: 'STRING' },
    ];
    const r = composeNaming({ categoryName: 'MOSFET', prefix: 'Q', fields, params: { channel: 'N', vds: '30', package: 'SOT-23' } });
    expect(r.name).toBe('MOSFET N 30V SOT-23');
    expect(r.code).toBe('Q-N-30V-SOT23');
  });
});

describe('collision-free quantity codes', () => {
  const R = [{ key: 'resistance', type: 'QUANTITY', unit: 'Ω' }, { key: 'footprint', type: 'ENUM' }];
  const C = [{ key: 'capacitance', type: 'QUANTITY', unit: 'F' }];
  const code = (fields: typeof R, params: Record<string, unknown>) =>
    composeNaming({ prefix: 'X', fields, params }).code;

  it('keeps milliohm and megohm apart (unit dropped from the code)', () => {
    expect(code(R, { resistance: '10m', footprint: '0603' })).toBe('X-0.01-0603');
    expect(code(R, { resistance: '10M', footprint: '0603' })).toBe('X-10M-0603');
  });
  it('writes micro as U instead of dropping it', () => {
    expect(code(C, { capacitance: '4.7u' })).toBe('X-4.7UF');
    expect(code(C, { capacitance: '4.7µ' })).toBe('X-4.7UF');
    expect(code(C, { capacitance: '4.7' })).toBe('X-4.7F');
  });
  it('spells negative values so -5 V and +5 V differ', () => {
    expect(quantityCodeToken(-5, 'V')).toBe('NEG5V');
    expect(quantityCodeToken(5, 'V')).toBe('5V');
  });
});

describe('toIdentifier', () => {
  it('makes slugs the category form accepts', () => {
    expect(toIdentifier('Quarzi')).toBe('quarzi');
    expect(toIdentifier('Relè allo stato solido')).toBe('rele_allo_stato_solido');
    expect(toIdentifier(' TRIAC / SCR (10-A) ')).toBe('triac_scr_10_a');
    expect(toIdentifier('Ω')).toBe('');
  });
});

describe('different parts of the default categories get different codes', () => {
  const named = (slug: string, params: Record<string, unknown>) => {
    const c = taxonomyLeaves().find((l) => l.slug === slug)!;
    for (const k of Object.keys(params)) expect(c.fields.some((f) => f.key === k), `${slug}.${k}`).toBe(true);
    return composeNaming({ categoryName: c.name, prefix: c.codePrefix, fields: c.fields, params });
  };
  it.each([
    ['screws', { thread: 'M3', length: '10' }, { thread: 'M4', length: '20' }],
    ['screws', { thread: 'M3', length: '10', head: 'Svasata' }, { thread: 'M3', length: '10', head: 'Cilindrica' }],
    ['standoffs', { thread: 'M3', length: '10' }, { thread: 'M3', length: '15' }],
    ['connectors', { type: 'JST-XH', pins: 4 }, { type: 'JST-PH', pins: 2 }],
    ['terminal_blocks', { positions: 2, pitch: '5.08' }, { positions: 3, pitch: '5.08' }],
    ['heat_shrink', { diameter: '2.5', ratio: '2:1' }, { diameter: '25', ratio: '2:1' }],
    ['logic_ics', { family: '74HC', function: '595' }, { family: '74HC', function: '165' }],
    ['dev_boards', { platform: 'ESP32' }, { platform: 'Arduino Uno' }],
    ['displays', { resolution: '128x64' }, { resolution: '128x32' }],
    ['fans', { size: '40x40x10' }, { size: '60x60x15' }],
    ['ic_sockets', { type: 'DIP', pins: 28, width: '7.62' }, { type: 'DIP', pins: 28, width: '15.24' }],
    ['fuse_holders', { form_factor: '5x20 mm', mounting: 'THT' }, { form_factor: '5x20 mm', mounting: 'A pannello' }],
    ['battery_holders', { form_factor: '18650', mounting: 'SMD' }, { form_factor: '18650', mounting: 'Con fili' }],
    ['breakout_modules', { chip: 'BME280' }, { chip: 'BMP280' }],
    ['encoders', { pulses_per_rev: 20 }, { pulses_per_rev: 24 }],
    ['resistor_networks', { resistance: '10k', elements: 4 }, { resistance: '10k', elements: 8 }],
    ['transformers', { turns_ratio: '1:10', inductance: '7u' }, { turns_ratio: '1:10', inductance: '10u' }],
    ['addressable_leds', { color: 'RGB', chip: 'WS2812B', footprint: '5050' }, { color: 'RGB', chip: 'SK6812', footprint: '5050' }],
    ['leds', { color: 'Bianco', color_temperature: '3000K' }, { color: 'Bianco', color_temperature: '6000K' }],
    ['switches', { type: 'Toggle', contacts: 'SPST' }, { type: 'Toggle', contacts: 'DPDT' }],
    ['terminal_blocks', { positions: 2, connection: 'A vite' }, { positions: 2, connection: 'Push-in' }],
    ['batteries', { capacity: '2000mAh', form_factor: '18650' }, { capacity: '2000mAh', form_factor: '21700' }],
  ])('%s %o / %o', (slug, a, b) => {
    expect(named(slug, a).code).not.toBe(named(slug, b).code);
  });
  it('secondary parameters added later leave the codes already printed as they are', () => {
    const same = (slug: string, base: Record<string, unknown>, extra: Record<string, unknown>) =>
      expect(named(slug, { ...base, ...extra }), slug).toEqual(named(slug, base));
    same('capacitors', { capacitance: '220u', voltage: '10' }, { case_size: '6.3x5.4 mm' });
    same('leds', { color: 'Verde', vf: '3.3' }, { viewing_angle: '120°' });
    same('buck_converters', { vout: '5' }, { adjustable: false, mount: 'SMD' });
    same('connectors', { type: 'A Vite', pins: 2 }, { wire_range: '14-26 AWG' });
    same('wireless_modules', { protocol: 'LoRa', frequency: '930M' }, { frequency_min: '803M', frequency_max: '930M', antenna_connector: 'IPEX' });
    same('mosfets', { channel: 'N', vds: '30' }, { vgs_max: '20' });
    same('sensors', { measurand: 'Temperatura' }, { mount: 'SMD', i2c_address: '0x44 / 0x45' });
    same('addressable_leds', { color: 'RGBW', chip: 'SK6812' }, {
      led_protocol: '1 filo', signal_rate: '800k', body_color: 'Nero', viewing_angle: '120', mount: 'SMD',
      channel_current: 'RGB 8 mA, W 16,5 mA', channel_intensity: 'R 200-385 mcd', channel_wavelength: 'R 617-625 nm',
    });
    same('relays', { coil_voltage: '230' }, { coil_type: 'AC' });
    same('transformers', { turns_ratio: '1:10', inductance: '7u' }, {
      transformer_type: 'Elevatore', primary_current: '0.6', inductance_tolerance: '20', leakage_inductance: '0.4u',
      primary_dcr: '0.5', secondary_dcr: '60', working_frequency: '100k', mount: 'SMD', case_size: '3.2x2.5x1.55 mm',
    });
  });
  it('reads naturally', () => {
    expect(named('addressable_leds', { color: 'RGBW', chip: 'SK6812', color_temperature: '3000K', voltage_min: '3.7V', voltage_max: '5.5V', footprint: '5050' }))
      .toEqual({ name: 'LED indirizzabili RGBW SK6812 3000K 3.7V 5.5V 5050', code: 'D-RGBW-SK6812-3000K-3.7V-5.5V-5050' });
    expect(named('bjts', { type: 'NPN', package: '\tSOT-23' }).name).toMatch(/ NPN SOT-23$/);
    expect(named('screws', { thread: 'M3', length: '10 mm', head: 'Svasata', material: 'Inox' }).name).toMatch(/M3 10 mm Svasata Inox$/);
    expect(named('transformers', { turns_ratio: '1:10', inductance: '7u' }).code).toBe('T-1X10-7UH');
    expect(named('terminal_blocks', { positions: 2, pitch: '5.08' }).code).toMatch(/-5\.08$/);
  });
  it('leaves out long descriptions, and includes the text a category requires', () => {
    const fields = [{ key: 'type', type: 'STRING' }, { key: 'my_field', type: 'STRING', required: true }, { key: 'note', type: 'STRING' }];
    const r = composeNaming({ categoryName: 'Valvole', prefix: 'V', fields, params: { type: 'x'.repeat(40), my_field: 'ECC83', note: 'bella' } });
    expect(r).toEqual({ name: 'Valvole ECC83', code: 'V-ECC83' });
  });
});

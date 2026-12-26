import { describe, expect, it } from 'vitest';
import { taxonomyLeaves } from './taxonomy.js';
import {
  compareQuantities,
  formatEngineering,
  parseQuantity,
  sortByEngineeringValue,
} from './units.js';

describe('parseQuantity', () => {
  it('parses plain SI-prefixed values', () => {
    expect(parseQuantity('10k')?.magnitude).toBe(10_000);
    expect(parseQuantity('4.7k')?.magnitude).toBeCloseTo(4_700);
    expect(parseQuantity('100')?.magnitude).toBe(100);
    expect(parseQuantity('1M')?.magnitude).toBe(1_000_000);
  });

  it('parses values with units', () => {
    const r = parseQuantity('4.7kΩ');
    expect(r?.magnitude).toBeCloseTo(4_700);
    expect(r?.unit).toBe('Ω');

    expect(parseQuantity('100nF')?.magnitude).toBeCloseTo(100e-9);
    expect(parseQuantity('0.1µF')?.magnitude).toBeCloseTo(0.1e-6);
    expect(parseQuantity('2.2uF')?.magnitude).toBeCloseTo(2.2e-6);
    expect(parseQuantity('470pF')?.magnitude).toBeCloseTo(470e-12);
  });

  it('parses EIA notation (prefix as decimal point)', () => {
    expect(parseQuantity('4k7')?.magnitude).toBeCloseTo(4_700);
    expect(parseQuantity('4R7')?.magnitude).toBeCloseTo(4.7);
    expect(parseQuantity('2M2')?.magnitude).toBeCloseTo(2_200_000);
    expect(parseQuantity('1R0')?.magnitude).toBeCloseTo(1.0);
  });

  it('handles European decimal comma', () => {
    expect(parseQuantity('4,7k')?.magnitude).toBeCloseTo(4_700);
  });

  it('returns null for non-numeric input', () => {
    expect(parseQuantity('abc')).toBeNull();
    expect(parseQuantity('')).toBeNull();
  });

  it('distinguishes Hz from a stray H', () => {
    expect(parseQuantity('16MHz')?.unit).toBe('Hz');
    expect(parseQuantity('10µH')?.unit).toBe('H');
  });
});

describe('compareQuantities & sorting', () => {
  it('orders resistor values by magnitude, not alphabetically', () => {
    const input = ['1kΩ', '100kΩ', '100Ω', '4.7kΩ', '1MΩ', '220Ω', '10kΩ', '2.2kΩ', '470Ω'];
    const sorted = sortByEngineeringValue(input, (v) => v);
    expect(sorted).toEqual([
      '100Ω',
      '220Ω',
      '470Ω',
      '1kΩ',
      '2.2kΩ',
      '4.7kΩ',
      '10kΩ',
      '100kΩ',
      '1MΩ',
    ]);
  });

  it('sorts descending', () => {
    expect(sortByEngineeringValue(['1k', '100', '1M'], (v) => v, 'desc')).toEqual([
      '1M',
      '1k',
      '100',
    ]);
  });

  it('compareQuantities matches expectations', () => {
    expect(compareQuantities('1kΩ', '470Ω')).toBeGreaterThan(0);
    expect(compareQuantities('100nF', '1µF')).toBeLessThan(0);
  });
});

describe('formatEngineering', () => {
  it('round-trips magnitudes into engineering strings', () => {
    expect(formatEngineering(4_700, 'Ω')).toBe('4.7kΩ');
    expect(formatEngineering(1_000_000, 'Ω')).toBe('1MΩ');
    expect(formatEngineering(100e-9, 'F')).toBe('100nF');
    expect(formatEngineering(0, 'Ω')).toBe('0Ω');
  });
});

describe('values written the usual way, given the unit of the field', () => {
  it.each([
    ['2000mAh', 'Ah', 2], ['2.5 Ah', 'Ah', 2.5], ['2500m', 'Ah', 2.5],
    ['16MB', 'B', 16e6], ['256KB', 'B', 256e3], ['256kB', 'B', 256e3], ['4Mbit', 'B', 0.5e6], ['4Mb', 'B', 0.5e6],
    ['1%', '%', 1], ['±5 %', '%', 5], ['+/-10%', '%', 10], ['0,5', '%', 0.5],
    ['620nm', 'nm', 620], ['1.55µm', 'nm', 1550], ['2000mcd', 'mcd', 2000], ['2cd', 'mcd', 2000],
    ['30nC', 'C', 30e-9], ['2m', 'm', 2], ['10mm', 'm', 0.01], ['20m', 'A', 0.02], ['20mA', 'A', 0.02],
    ['1Mbps', 'bit/s', 1e6], ['1 Mbit/s', 'bit/s', 1e6], ['1M', 'bit/s', 1e6], ['100ksps', 'Hz', 1e5],
    ['3950K', 'K', 3950], ['3950k', 'K', 3950], ['±20ppm', 'ppm', 20], ['50ns', 's', 50e-9],
    ['100ppm', 'ppm/°C', 100], ['50ppm/°C', 'ppm/°C', 50], ['10k\u2126', 'Ω', 1e4], ['4k7', 'Ω', 4700],
  ])('%s in %s', (raw, unit, expected) => {
    expect(parseQuantity(raw, unit)?.magnitude).toBeCloseTo(expected, 12);
  });

  it('still refuses what is not a value', () => {
    for (const raw of ['abc', '12xyz', '5 pippo%']) expect(parseQuantity(raw, '%'), raw).toBeNull();
  });

  it('does not put a prefix on units that take none', () => {
    expect(formatEngineering(2000, 'mcd')).toBe('2000mcd');
    expect(formatEngineering(1550, 'nm')).toBe('1550nm');
    expect(formatEngineering(0.5, '%')).toBe('0.5%');
    expect(formatEngineering(2.5, 'Ah')).toBe('2.5Ah');
  });

  it('what is shown can be typed back, for every unit of the default categories', () => {
    const units = new Set(taxonomyLeaves().flatMap((c) => c.fields).flatMap((f) => (f.type === 'QUANTITY' ? [f.unit!] : [])));
    for (const unit of units) {
      for (const value of [0.05, 0.5, 1, 47, 2000, 1.5e6]) {
        const shown = formatEngineering(value, unit);
        expect(parseQuantity(shown, unit)?.magnitude, `${shown} (${unit})`).toBeCloseTo(value, 6);
      }
    }
  });
});

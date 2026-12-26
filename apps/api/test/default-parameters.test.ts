import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { taxonomyLeaves, type FieldTemplate } from '@partengine/core';
import { Prisma } from '@prisma/client';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { describeDb, makeCtx, type Ctx } from './helpers';

const read = (...p: string[]) => readFileSync(path.join(__dirname, ...p), 'utf8');
const migration = (name: string) => read('..', 'prisma', 'migrations', name, 'migration.sql');
const MIGRATION = migration('20261228000000_default_parameters');
const MORE = migration('20261229000000_more_parameters'); // 1.0.4
const TRANSFORMERS = migration('20261230000000_transformer_parameters'); // 1.0.5
const REVIEW = migration('20261231000000_parts_review'); // 1.0.5
/** One statement at a time: a prepared one takes a single command. */
const review = async (tx: Prisma.TransactionClient) => {
  const at = REVIEW.indexOf('$migration$;') + '$migration$;'.length;
  for (const sql of [REVIEW.slice(0, at), ...REVIEW.slice(at).split(/;\n/)]) if (sql.trim()) await tx.$executeRawUnsafe(sql);
};
/** The parameters 1.0.0 and 1.0.1 shipped with. */
const OLD = JSON.parse(read('fixtures', 'parameters-1.0.1.json')) as { slug: string; fields: FieldTemplate[] }[];

type Tx = Prisma.TransactionClient;
class Rollback extends Error {}

describeDb('default parameters after an update', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await makeCtx(); });
  afterAll(async () => { await ctx?.prisma.$disconnect(); });

  /** Run on a warehouse with the 1.0.1 parameters, then put everything back. */
  const onOldWarehouse = (fn: (tx: Tx) => Promise<void>) =>
    ctx.prisma
      .$transaction(
        async (tx) => {
          for (const { slug, fields } of OLD) {
            const { id } = await tx.category.upsert({
              where: { slug }, create: { slug, name: slug, isSystem: true }, update: { isSystem: true }, select: { id: true },
            });
            await tx.categoryField.deleteMany({ where: { categoryId: id } });
            await tx.categoryField.createMany({
              data: fields.map((f, i) => ({
                categoryId: id, key: f.key, label: f.label, type: f.type, unit: f.unit,
                options: (f.options as string[]) ?? undefined, required: f.required ?? false, sortOrder: i,
              })),
            });
          }
          await fn(tx);
          throw new Rollback();
        },
        { timeout: 60_000 },
      )
      .catch((e) => { if (!(e instanceof Rollback)) throw e; });

  const fieldsOf = async (tx: Tx, slug: string) =>
    tx.categoryField.findMany({ where: { category: { slug } }, orderBy: { sortOrder: 'asc' } });
  const keysOf = async (tx: Tx, slug: string) => (await fieldsOf(tx, slug)).map((f) => f.key);
  const field = (tx: Tx, slug: string, key: string) => tx.categoryField.findFirstOrThrow({ where: { key, category: { slug } } });
  let n = 0;
  const part = async (tx: Tx, slug: string, parameters: Record<string, string>, values: Record<string, { numeric?: number; text?: string }>) => {
    const category = await tx.category.findUniqueOrThrow({ where: { slug } });
    const { id } = await tx.component.create({
      data: { internalCode: `TEST-PARAM-${Date.now()}-${n++}`, name: 'x', categoryId: category.id, parameters, footprint: parameters.footprint },
    });
    for (const [key, v] of Object.entries(values)) {
      await tx.componentParameterValue.create({ data: { componentId: id, fieldId: (await field(tx, slug, key)).id, fieldKey: key, ...v } });
    }
    return id;
  };

  it('an untouched warehouse ends up exactly like a new one', async () => {
    await onOldWarehouse(async (tx) => {
      await tx.$executeRawUnsafe(MIGRATION);
      await tx.$executeRawUnsafe(MORE);
      await tx.$executeRawUnsafe(TRANSFORMERS);
      await review(tx);
      for (const leaf of taxonomyLeaves()) {
        // Categories added after 1.0.2 come from taxonomy.ts, not from here.
        if (!OLD.some((o) => o.slug === leaf.slug)) continue;
        const got = (await fieldsOf(tx, leaf.slug)).map((f) => [f.key, f.label, f.type, f.unit, f.options, f.required]);
        expect(got, leaf.slug).toEqual(
          leaf.fields.map((f) => [f.key, f.label, f.type, f.unit ?? null, f.options ?? null, f.required ?? false]),
        );
      }
      const once = await tx.categoryField.findMany({ orderBy: { id: 'asc' } });
      await tx.$executeRawUnsafe(MIGRATION);
      await tx.$executeRawUnsafe(MORE);
      await tx.$executeRawUnsafe(TRANSFORMERS);
      await review(tx);
      expect(await tx.categoryField.findMany({ orderBy: { id: 'asc' } })).toEqual(once);
    });
  });

  it('1.0.4 only adds: parts and own changes stay as they are', async () => {
    await onOldWarehouse(async (tx) => {
      await tx.$executeRawUnsafe(MIGRATION);
      const relay = await part(tx, 'relays', { coil_voltage: '230V' }, { coil_voltage: { numeric: 230 } });
      const { categoryId } = await field(tx, 'leds', 'vf');
      await tx.categoryField.create({ data: { categoryId, key: 'viewing_angle', label: 'Il mio angolo', type: 'STRING', sortOrder: 99 } });
      await tx.categoryField.delete({ where: { id: (await field(tx, 'connectors', 'gender')).id } });
      const before = await tx.component.findUniqueOrThrow({ where: { id: relay }, include: { parameterValues: true } });
      await tx.$executeRawUnsafe(MORE);

      expect(await tx.component.findUniqueOrThrow({ where: { id: relay }, include: { parameterValues: true } })).toEqual(before);
      expect((await keysOf(tx, 'relays')).slice(0, 2)).toEqual(['coil_voltage', 'coil_type']);
      expect((await field(tx, 'leds', 'viewing_angle')).label).toBe('Il mio angolo');
      expect(await keysOf(tx, 'connectors')).toEqual([
        'type', 'pins', 'pitch', 'mount', 'current_rating', 'voltage_rating', 'wire_range',
      ]);
    });
  });

  it('1.0.5 only adds the parameters of the transformers', async () => {
    await onOldWarehouse(async (tx) => {
      await tx.$executeRawUnsafe(MIGRATION);
      await tx.$executeRawUnsafe(MORE);
      const id = await part(tx, 'transformers', { turns_ratio: '1:10' }, { turns_ratio: { text: '1:10' } });
      const { categoryId } = await field(tx, 'transformers', 'power');
      await tx.categoryField.create({ data: { categoryId, key: 'mine', label: 'Il mio', type: 'STRING', sortOrder: 99 } });
      const get = () => tx.component.findUniqueOrThrow({ where: { id }, include: { parameterValues: true } });
      const [before, keys] = [await get(), await keysOf(tx, 'transformers')];
      await tx.$executeRawUnsafe(TRANSFORMERS);

      expect(await get()).toEqual(before);
      const after = await keysOf(tx, 'transformers');
      expect(after.slice(0, keys.length)).toEqual(keys); // an own parameter: the new ones go last
      expect(after).toHaveLength(keys.length + 10);
    });
  });

  it('1.0.5 adds what a real warehouse was missing, and cleans pasted text', async () => {
    await onOldWarehouse(async (tx) => {
      await tx.$executeRawUnsafe(MIGRATION);
      await tx.$executeRawUnsafe(MORE);
      const get = (id: string) => tx.component.findUniqueOrThrow({ where: { id }, include: { parameterValues: true } });
      const bjt = await part(tx, 'bjts', { type: 'NPN', package: '\tSOT-23' }, { package: { text: '\tSOT-23' } });
      await tx.component.update({ where: { id: bjt }, data: { footprint: '\tSOT-23', name: 'BJT NPN \tSOT-23' } });
      const cap = await part(tx, 'capacitors', { capacitance: '10u', case_size: '6.3x5.4 mm' }, { capacitance: { numeric: 1e-5 } });
      const mine = ['Rosso', 'Il mio'];
      await tx.categoryField.update({ where: { id: (await field(tx, 'leds', 'color')).id }, data: { options: mine } });
      const before = await get(cap);
      await review(tx);

      expect(await get(cap)).toEqual(before);
      const b = await get(bjt);
      expect([b.footprint, b.name, b.parameters]).toEqual(['SOT-23', 'BJT NPN SOT-23', { type: 'NPN', package: 'SOT-23' }]);
      expect(b.parameterValues.map((v) => v.text)).toEqual(['SOT-23']);
      expect((await field(tx, 'leds', 'color')).options).toEqual(mine);
      expect(await keysOf(tx, 'sensors')).toEqual(expect.arrayContaining(['package', 'mount', 'i2c_address']));
    });
  });

  it('keeps the data of the parts', async () => {
    await onOldWarehouse(async (tx) => {
      const mcu = await part(tx, 'microcontrollers', { family: 'STM32', voltage: '3.3' }, { family: { text: 'STM32' }, voltage: { numeric: 3.3 } });
      const res = await part(tx, 'resistors', { resistance: '10k', footprint: 'Axiale' }, { resistance: { numeric: 1e4 }, footprint: { text: 'Axiale' } });
      const cable = await part(tx, 'cables', { length: '10m' }, { length: { numeric: 0.01 } });
      const plain = await part(tx, 'cables', { length: '2' }, { length: { numeric: 2 } });
      const { categoryId } = await field(tx, 'cables', 'length');
      await tx.categoryField.create({ data: { categoryId, key: 'leak', label: 'Dispersione', type: 'QUANTITY', unit: 'mA' } });
      const custom = await part(tx, 'cables', { leak: '1,5 mA' }, { leak: { numeric: 0.0015 } });
      const values = await tx.componentParameterValue.count();
      await tx.$executeRawUnsafe(MIGRATION);

      expect(await tx.componentParameterValue.count()).toBe(values);
      const get = (id: string) => tx.component.findUniqueOrThrow({ where: { id }, include: { parameterValues: true } });
      // The voltage in use stays, next to the new pair.
      expect((await get(mcu)).parameters).toEqual({ family: 'STM32', voltage: '3.3' });
      const keys = await keysOf(tx, 'microcontrollers');
      expect(keys.slice(keys.indexOf('voltage'), keys.indexOf('voltage') + 3)).toEqual(['voltage', 'voltage_min', 'voltage_max']);
      expect(await keysOf(tx, 'memories')).not.toContain('voltage');

      const r = await get(res);
      expect([r.parameters, r.footprint]).toEqual([{ resistance: '10k', footprint: 'Assiale' }, 'Assiale']);
      expect(r.parameterValues.find((v) => v.fieldKey === 'footprint')?.text).toBe('Assiale');
      expect(Number((await get(cable)).parameterValues[0].numeric)).toBe(10);
      expect(Number((await get(plain)).parameterValues[0].numeric)).toBe(2);
      expect(Number((await get(custom)).parameterValues[0].numeric)).toBe(1.5);
    });
  });

  it('leaves alone what the user changed', async () => {
    await onOldWarehouse(async (tx) => {
      // Own choices, an own parameter, another order, a renamed one, a deleted category.
      const mine = ['0603', 'Axiale', 'Il mio'];
      await tx.categoryField.update({ where: { id: (await field(tx, 'resistors', 'footprint')).id }, data: { options: mine } });
      const res = await part(tx, 'resistors', { footprint: 'Axiale' }, { footprint: { text: 'Axiale' } });
      const { categoryId } = await field(tx, 'inductors', 'dcr');
      await tx.categoryField.create({ data: { categoryId, key: 'mount', label: 'Il mio montaggio', type: 'STRING', sortOrder: 99 } });
      await tx.categoryField.update({ where: { id: (await field(tx, 'sensors', 'voltage')).id }, data: { label: 'Alimentazione' } });
      await tx.categoryField.update({ where: { id: (await field(tx, 'drivers_interfaces', 'data_rate')).id }, data: { label: 'Banda' } });
      await tx.categoryField.delete({ where: { id: (await field(tx, 'adc', 'voltage')).id } });
      await tx.category.update({ where: { slug: 'screws' }, data: { isSystem: false } });
      await tx.$executeRawUnsafe(MIGRATION);

      expect((await field(tx, 'resistors', 'footprint')).options).toEqual(mine);
      expect((await tx.component.findUniqueOrThrow({ where: { id: res } })).footprint).toBe('Axiale');
      expect(await keysOf(tx, 'inductors')).toEqual([
        'inductance', 'current_rated', 'current_saturation', 'dcr', 'shielded', 'srf', 'mount', 'tolerance', 'package',
      ]);
      expect((await field(tx, 'inductors', 'mount')).label).toBe('Il mio montaggio');
      expect(await keysOf(tx, 'sensors')).toEqual(OLD.find((o) => o.slug === 'sensors')!.fields.map((f) => f.key));
      const rate = await field(tx, 'drivers_interfaces', 'data_rate');
      expect([rate.label, rate.unit]).toEqual(['Banda', 'Hz']);
      expect(await keysOf(tx, 'adc')).not.toContain('voltage_min');
      expect(await keysOf(tx, 'screws')).toEqual(['type', 'thread', 'length', 'material']);
    });
  });
});

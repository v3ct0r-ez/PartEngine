import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  RELATED_CATEGORIES,
  buildCategoryKeywords,
  parseQuantity,
  parseSearchQuery,
  projectParameters,
  validateParameters,
  type FieldTemplate,
  type SearchQuery,
} from '@partengine/core';
import { Prisma } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type {
  CreateComponentDto,
  SearchComponentsDto,
  UpdateComponentDto,
} from './components.dto';

/** Scalar Component columns that can be sorted directly; anything else is
 * treated as a (unit-aware) parameter sort against the indexed projection. */
const SCALAR_SORT_FIELDS = new Set(['internalCode', 'name', 'mpn', 'footprint', 'createdAt', 'updatedAt']);

/** Sort fields that map to a related record's name rather than a scalar column. */
const RELATION_SORT_FIELDS: Record<string, 'category' | 'manufacturer'> = {
  category: 'category',
  manufacturer: 'manufacturer',
};

/** Keep only the parameter keys the category actually defines — unknown keys
 * would otherwise be stored verbatim in the JSONB column (unvalidated data). */
function pickKnownParams(fields: FieldTemplate[], params: Record<string, unknown>) {
  const types = new Map(fields.map((f) => [f.key, f.type]));
  return Object.fromEntries(
    Object.entries(params)
      .filter(([k]) => types.has(k))
      // A choice must stay exactly as it is in its list.
      .map(([k, v]) => [k, typeof v === 'string' && types.get(k) !== 'ENUM' ? tidy(v) : v]),
  );
}

/** Text pasted from a web page brings tabs and spaces along: "\tSOT-23" would
 * look right and never be found by searching SOT-23. */
function tidy<T extends string | undefined>(text: T): T {
  return (typeof text === 'string' ? text.replace(/[^\S\r\n]+/g, ' ').trim() : text) as T;
}

/** Collapse per-location stockLevels into a single `onHand` total (and drop the
 * raw rows from the payload) so the list can show a warehouse-quantity column. */
function withOnHand<T extends { stockLevels?: { quantity: unknown }[] }>(items: T[]) {
  return items.map(({ stockLevels, ...rest }) => ({
    ...rest,
    onHand: (stockLevels ?? []).reduce((sum, l) => sum + Number(l.quantity), 0),
  }));
}

@Injectable()
export class ComponentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  // Short-lived cache of category keywords so the NL search parser recognises
  // admin-created categories without a DB hit on every keystroke.
  private catKeywordsCache?: { at: number; keywords: Record<string, string> };

  private async categoryKeywords(): Promise<Record<string, string>> {
    if (this.catKeywordsCache && Date.now() - this.catKeywordsCache.at < 60_000) {
      return this.catKeywordsCache.keywords;
    }
    // Only leaf categories — group names shouldn't hijack the search.
    const cats = await this.prisma.category.findMany({ where: { isGroup: false }, select: { slug: true, name: true } });
    const keywords = buildCategoryKeywords(cats);
    this.catKeywordsCache = { at: Date.now(), keywords };
    return keywords;
  }

  /** Load a category's field definitions as core FieldTemplates. */
  private async fieldsFor(categoryId: string): Promise<FieldTemplate[]> {
    const fields = await this.prisma.categoryField.findMany({ where: { categoryId } });
    return fields.map((f) => ({
      key: f.key,
      label: f.label,
      type: f.type as FieldTemplate['type'],
      unit: f.unit ?? undefined,
      options: (f.options as string[] | null) ?? undefined,
      required: f.required,
      validation: (f.validation as FieldTemplate['validation']) ?? undefined,
    }));
  }

  async create(dto: CreateComponentDto, userId?: string) {
    const fields = await this.fieldsFor(dto.categoryId);
    const params = pickKnownParams(fields, dto.parameters ?? {});

    const errors = validateParameters(fields, params);
    if (errors.length) throw new BadRequestException({ message: 'Validation failed', errors });

    const projected = projectParameters(fields, params);

    const saved = await this.prisma.$transaction(async (tx) => {
      const fieldByKey = new Map(
        (await tx.categoryField.findMany({ where: { categoryId: dto.categoryId } })).map((f) => [
          f.key,
          f,
        ]),
      );

      const component = await tx.component.create({
        data: {
          internalCode: tidy(dto.internalCode),
          name: tidy(dto.name),
          description: dto.description,
          aliases: dto.aliases ?? [],
          tags: dto.tags ?? [],
          categoryId: dto.categoryId,
          manufacturerId: dto.manufacturerId,
          mpn: tidy(dto.mpn),
          footprint: tidy(dto.footprint),
          package: tidy(dto.package),
          minQty: dto.minQty,
          maxQty: dto.maxQty,
          idealQty: dto.idealQty,
          avgPrice: dto.avgPrice,
          lastPrice: dto.lastPrice,
          currency: dto.currency ?? undefined,
          parameters: params as Prisma.InputJsonValue,
          parameterValues: {
            create: projected
              .filter((p) => fieldByKey.has(p.fieldKey))
              .map((p) => ({
                fieldId: fieldByKey.get(p.fieldKey)!.id,
                fieldKey: p.fieldKey,
                numeric: p.numeric ?? undefined,
                text: p.text ?? undefined,
                boolean: p.boolean ?? undefined,
              })),
          },
        },
      });
      return component;
    });
    await this.notifications.evaluateComponent(saved.id).catch(() => undefined);
    return saved;
  }

  async findOne(id: string) {
    const component = await this.prisma.component.findFirst({
      where: { id, deletedAt: null },
      include: { category: true, manufacturer: true, stockLevels: true, attachments: true },
    });
    if (!component) throw new NotFoundException('Component not found');
    return component;
  }

  /**
   * Update a component. Parameters are re-validated against the (possibly
   * changed) category's fields and the indexed projection is rebuilt. Only the
   * provided fields are changed. The audit interceptor records the change.
   */
  async update(id: string, dto: UpdateComponentDto) {
    const existing = await this.prisma.component.findFirst({ where: { id, deletedAt: null } });
    if (!existing) throw new NotFoundException('Component not found');

    const categoryId = dto.categoryId ?? existing.categoryId;
    // If parameters (or the category) change, validate + reproject them.
    const reproject = dto.parameters !== undefined || dto.categoryId !== undefined;
    let params = (dto.parameters ?? (existing.parameters as Record<string, unknown>)) ?? {};

    if (reproject) {
      const fields = await this.fieldsFor(categoryId);
      params = pickKnownParams(fields, params);
      const errors = validateParameters(fields, params);
      if (errors.length) throw new BadRequestException({ message: 'Validation failed', errors });
    }

    const saved = await this.prisma.$transaction(async (tx) => {
      const data: Prisma.ComponentUpdateInput = {
        name: tidy(dto.name),
        description: dto.description,
        aliases: dto.aliases,
        tags: dto.tags,
        mpn: tidy(dto.mpn),
        footprint: tidy(dto.footprint),
        package: tidy(dto.package),
        minQty: dto.minQty,
        maxQty: dto.maxQty,
        idealQty: dto.idealQty,
        avgPrice: dto.avgPrice,
        lastPrice: dto.lastPrice,
        currency: dto.currency,
        ...(dto.internalCode ? { internalCode: tidy(dto.internalCode) } : {}),
        ...(dto.categoryId ? { category: { connect: { id: dto.categoryId } } } : {}),
        ...(dto.manufacturerId
          ? { manufacturer: { connect: { id: dto.manufacturerId } } }
          : {}),
        ...(reproject ? { parameters: params as Prisma.InputJsonValue } : {}),
      };

      if (reproject) {
        const fields = await this.fieldsFor(categoryId);
        const projected = projectParameters(fields, params);
        const fieldByKey = new Map(
          (await tx.categoryField.findMany({ where: { categoryId } })).map((f) => [f.key, f]),
        );
        // Replace the indexed projection wholesale.
        await tx.componentParameterValue.deleteMany({ where: { componentId: id } });
        data.parameterValues = {
          create: projected
            .filter((p) => fieldByKey.has(p.fieldKey))
            .map((p) => ({
              fieldId: fieldByKey.get(p.fieldKey)!.id,
              fieldKey: p.fieldKey,
              numeric: p.numeric ?? undefined,
              text: p.text ?? undefined,
              boolean: p.boolean ?? undefined,
            })),
        };
      }

      return tx.component.update({ where: { id }, data });
    });
    await this.notifications.evaluateComponent(saved.id).catch(() => undefined);
    return saved;
  }

  /**
   * Intelligent search: parses the natural-language query into category +
   * parameter ranges + leftover full-text, then filters on the indexed
   * projection. (FTS/trgm ranking is applied via raw SQL — see docs/SEARCH.md.)
   */
  async search(dto: SearchComponentsDto) {
    const parsed = parseSearchQuery(dto.q ?? '', { categoryKeywords: await this.categoryKeywords() });
    const result = await this.searchParsed(dto, parsed);
    // A word can name a category and still be part of a name ("driver motore"):
    // if reading it as a category finds nothing, look for the words as written.
    if (result.items.length === 0 && parsed.category && !dto.categorySlug) {
      const words = String(dto.q).trim().split(/\s+/);
      return this.searchParsed(dto, { params: {}, text: words });
    }
    return result;
  }

  private async searchParsed(dto: SearchComponentsDto, parsed: SearchQuery) {
    const take = Math.min(dto.limit ?? 50, 200);

    const where: Prisma.ComponentWhereInput = { deletedAt: null };
    // Explicit category from the filter sidebar takes precedence over a category
    // keyword parsed out of the free-text query.
    const categorySlug = dto.categorySlug ?? parsed.category;
    if (dto.categorySlug) where.category = { slug: dto.categorySlug };
    else if (parsed.category) where.category = { slug: { in: [parsed.category, ...(RELATED_CATEGORIES[parsed.category] ?? [])] } };
    if (parsed.footprint) where.footprint = { equals: parsed.footprint, mode: 'insensitive' };

    // Structured numeric parameters become projection filters.
    const paramFilters: Prisma.ComponentWhereInput[] = [];
    // Matched with a tiny relative tolerance, not exact equality: the parsed
    // value is a float (e.g. "100n" → 1.0000000000000001e-7) while the column
    // holds the exact decimal, so `=` would miss it.
    for (const [key, value] of Object.entries(parsed.params)) {
      const v = Number(value);
      if (!Number.isFinite(v)) continue;
      const eps = Math.abs(v) * 1e-6;
      const from = (v - eps) as unknown as Prisma.Decimal;
      const to = (v + eps) as unknown as Prisma.Decimal;
      const exact: Prisma.ComponentWhereInput = {
        parameterValues: { some: { fieldKey: key, numeric: { gte: from, lte: to } } },
      };
      // "3.3V" also finds the parts that work from 2 V to 3.6 V.
      const within: Prisma.ComponentWhereInput = {
        AND: [
          { parameterValues: { some: { fieldKey: 'voltage_min', numeric: { lte: to } } } },
          { parameterValues: { some: { fieldKey: 'voltage_max', numeric: { gte: from } } } },
        ],
      };
      paramFilters.push(key === 'voltage' ? { OR: [exact, within] } : exact);
    }

    // Explicit range filters from the UI, read in the unit of their field.
    const units = new Map<string, string>();
    if (dto.ranges?.length) {
      const fields = await this.prisma.categoryField.findMany({
        where: {
          key: { in: dto.ranges.map((r) => r.field) },
          unit: { not: null },
          ...(categorySlug ? { category: { slug: categorySlug } } : {}),
        },
        select: { key: true, unit: true },
      });
      for (const f of fields) if (f.unit) units.set(f.key, f.unit);
    }
    for (const range of dto.ranges ?? []) {
      const unit = units.get(range.field);
      const from = range.from != null ? parseQuantity(String(range.from), unit)?.magnitude : undefined;
      const to = range.to != null ? parseQuantity(String(range.to), unit)?.magnitude : undefined;
      paramFilters.push({
        parameterValues: {
          some: {
            fieldKey: range.field,
            numeric: {
              gte: from as unknown as Prisma.Decimal,
              lte: to as unknown as Prisma.Decimal,
            },
          },
        },
      });
    }
    if (paramFilters.length) where.AND = paramFilters;

    // Leftover words: EVERY word must appear somewhere (name, MPN, code, tags or
    // aliases), in any order — "stm32 lqfp" finds "STM32F103 … LQFP48".
    const words = parsed.text.flatMap((t) => t.split(/\s+/)).map((w) => w.trim()).filter(Boolean);
    if (words.length) {
      const textFilters: Prisma.ComponentWhereInput[] = words.map((w) => ({
        OR: [
          { name: { contains: w, mode: 'insensitive' } },
          { mpn: { contains: w, mode: 'insensitive' } },
          { internalCode: { contains: w, mode: 'insensitive' } },
          { description: { contains: w, mode: 'insensitive' } },
          { tags: { has: w } },
          // Alternative manufacturers/MPNs (single logical part) are searchable.
          { aliases: { has: w } },
        ],
      }));
      where.AND = [...((where.AND as Prisma.ComponentWhereInput[]) ?? []), ...textFilters];
    }

    const dir: Prisma.SortOrder = dto.sortDir === 'desc' ? 'desc' : 'asc';
    const include = {
      category: true,
      manufacturer: true,
      stockLevels: { select: { quantity: true } },
    };

    // Sorting by a QUANTITY parameter must be UNIT-AWARE: order by the indexed
    // base-SI magnitude in ComponentParameterValue, not by the lexical string.
    // We query the projection (whose `numeric` is already in base units) with the
    // component filter applied, so 100Ω < 1kΩ < 1MΩ comes out correctly.
    if (dto.sortField && !SCALAR_SORT_FIELDS.has(dto.sortField) && !RELATION_SORT_FIELDS[dto.sortField]) {
      // Total only on the first page (later pages reuse it client-side).
      const total = dto.cursor
        ? undefined
        : await this.prisma.componentParameterValue.count({
            where: { fieldKey: dto.sortField, numeric: { not: null }, component: where },
          });
      const rows = await this.prisma.componentParameterValue.findMany({
        where: { fieldKey: dto.sortField, numeric: { not: null }, component: where },
        // id tie-breaker: stable cursor pagination when many parts share a value.
        orderBy: [{ numeric: dir }, { id: 'asc' }],
        take: take + 1,
        ...(dto.cursor ? { cursor: { id: dto.cursor }, skip: 1 } : {}),
        include: { component: { include } },
      });
      const items = rows.map((r) => r.component);
      // Cursor = LAST row returned (the next query skips it with skip: 1).
      const nextCursor = rows.length > take ? rows[take - 1].id : null;
      return { items: withOnHand(items.slice(0, take)), nextCursor, parsed, total };
    }

    // Scalar column sort, related-record name sort, or the default order.
    const primary: Prisma.ComponentOrderByWithRelationInput = dto.sortField
      ? RELATION_SORT_FIELDS[dto.sortField]
        ? { [RELATION_SORT_FIELDS[dto.sortField]]: { name: dir } }
        : { [dto.sortField]: dir }
      : { internalCode: 'asc' };
    // id tie-breaker: without it, rows sharing the sort value (e.g. thousands of
    // "0603") can be skipped or repeated across cursor pages.
    const orderBy: Prisma.ComponentOrderByWithRelationInput[] = [primary, { id: 'asc' }];

    const total = dto.cursor ? undefined : await this.prisma.component.count({ where });
    const items = await this.prisma.component.findMany({
      where,
      take: take + 1,
      ...(dto.cursor ? { cursor: { id: dto.cursor }, skip: 1 } : {}),
      orderBy,
      include,
    });

    // Cursor = LAST row returned (the next query skips it with skip: 1).
    const nextCursor = items.length > take ? items[take - 1].id : null;
    return { items: withOnHand(items.slice(0, take)), nextCursor, parsed, total };
  }

  async remove(id: string) {
    await this.prisma.component.update({ where: { id }, data: { deletedAt: new Date() } });
    // A deleted part must not keep alerts open in the bell.
    await this.notifications.resolveEntity(id);
    return { id, deleted: true };
  }
}

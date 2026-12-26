import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { projectParameters, type FieldTemplate } from '@partengine/core';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type {
  CreateCategoryDto,
  FieldDto,
  UpdateCategoryDto,
  UpdateFieldDto,
} from './categories.dto';

/**
 * Admin management of categories and their data-driven "recognition" fields
 * (the per-category parameters). Lets an administrator add new component
 * categories and edit their parameters without code (spec: "senza scrivere
 * codice").
 */
@Injectable()
export class CategoriesService {
  constructor(private readonly prisma: PrismaService) {}

  list() {
    return this.prisma.category.findMany({
      // Complexity order (passive → semiconductors → ICs → …) lives in
      // sortOrder, seeded from the taxonomy declaration; name breaks ties.
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: {
        fields: { orderBy: { sortOrder: 'asc' } },
        // Only live parts count (soft-deleted ones are kept for history only).
        _count: { select: { components: { where: { deletedAt: null } } } },
      },
    });
  }

  async get(idOrSlug: string) {
    const category = await this.prisma.category.findFirst({
      where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
      include: { fields: { orderBy: { sortOrder: 'asc' } } },
    });
    if (!category) throw new NotFoundException('Category not found');
    return category;
  }

  async create(dto: CreateCategoryDto) {
    const exists = await this.prisma.category.findUnique({ where: { slug: dto.slug } });
    if (exists) throw new BadRequestException(`Esiste già una categoria con slug «${dto.slug}»: scegline un altro`);
    return this.prisma.category.create({
      data: {
        slug: dto.slug,
        name: dto.name,
        icon: dto.icon,
        parentId: dto.parentId,
        isGroup: dto.isGroup ?? false,
        codePrefix: dto.codePrefix,
      },
    });
  }

  async update(id: string, dto: UpdateCategoryDto) {
    await this.assertExists(id);
    return this.prisma.category.update({
      where: { id },
      data: { name: dto.name, icon: dto.icon, codePrefix: dto.codePrefix, parentId: dto.parentId },
    });
  }

  async remove(id: string) {
    const count = await this.prisma.component.count({ where: { categoryId: id, deletedAt: null } });
    if (count > 0) {
      throw new BadRequestException(`Impossibile eliminare: ${count} componente/i usano questa categoria`);
    }
    // Soft-deleted parts still reference the category (they're kept for the
    // movement history), so the row can't be removed — say so clearly instead
    // of failing on the foreign key.
    const archived = await this.prisma.component.count({ where: { categoryId: id, deletedAt: { not: null } } });
    if (archived > 0) {
      throw new BadRequestException(
        `Impossibile eliminare: la categoria contiene ${archived} componente/i eliminati conservati nello storico`,
      );
    }
    await this.prisma.category.delete({ where: { id } });
    return { id, deleted: true };
  }

  // ── Fields (recognition parameters) ──────────────────────
  async addField(categoryId: string, dto: FieldDto) {
    await this.assertExists(categoryId);
    const dup = await this.prisma.categoryField.findUnique({
      where: { categoryId_key: { categoryId, key: dto.key } },
    });
    if (dup) throw new BadRequestException(`Questa categoria ha già un parametro con chiave «${dto.key}»`);
    // Last: equal positions would leave the order (and the automatic names) to chance.
    const last = await this.prisma.categoryField.aggregate({ where: { categoryId }, _max: { sortOrder: true } });
    return this.prisma.categoryField.create({
      data: {
        categoryId,
        key: dto.key,
        label: dto.label,
        type: dto.type,
        unit: dto.unit,
        options: (dto.options as Prisma.InputJsonValue) ?? undefined,
        required: dto.required ?? false,
        validation: (dto.validation as Prisma.InputJsonValue) ?? undefined,
        isFilterable: dto.isFilterable ?? true,
        isSortable: dto.isSortable ?? true,
        sortOrder: dto.sortOrder ?? (last._max.sortOrder ?? -1) + 1,
      },
    });
  }

  async updateField(fieldId: string, dto: UpdateFieldDto) {
    const field = await this.prisma.categoryField.findUnique({ where: { id: fieldId } });
    if (!field) throw new NotFoundException('Field not found');
    const updated = await this.prisma.categoryField.update({
      where: { id: fieldId },
      data: {
        label: dto.label,
        type: dto.type,
        unit: dto.unit,
        options: dto.options !== undefined ? (dto.options as Prisma.InputJsonValue) : undefined,
        required: dto.required,
        validation:
          dto.validation !== undefined ? (dto.validation as Prisma.InputJsonValue) : undefined,
        isFilterable: dto.isFilterable,
        isSortable: dto.isSortable,
        sortOrder: dto.sortOrder,
      },
    });
    // Type/unit drive how values are projected (e.g. "10k" → 10000 Ω): rebuild
    // the indexed projection so range filters and unit-aware sorting stay right.
    if ((dto.type !== undefined && dto.type !== field.type) || (dto.unit !== undefined && dto.unit !== field.unit)) {
      await this.reprojectField(updated);
    }
    return updated;
  }

  /** Recompute one field's ComponentParameterValue rows for its category. */
  private async reprojectField(field: {
    id: string;
    categoryId: string;
    key: string;
    label: string;
    type: string;
    unit: string | null;
  }) {
    const template: FieldTemplate = {
      key: field.key,
      label: field.label,
      type: field.type as FieldTemplate['type'],
      unit: field.unit ?? undefined,
    };
    const components = await this.prisma.component.findMany({
      where: { categoryId: field.categoryId, deletedAt: null },
      select: { id: true, parameters: true },
    });
    await this.prisma.$transaction(async (tx) => {
      await tx.componentParameterValue.deleteMany({ where: { fieldId: field.id } });
      const rows = components.flatMap((c) =>
        projectParameters([template], (c.parameters as Record<string, unknown>) ?? {}).map((p) => ({
          componentId: c.id,
          fieldId: field.id,
          fieldKey: p.fieldKey,
          numeric: p.numeric ?? undefined,
          text: p.text ?? undefined,
          boolean: p.boolean ?? undefined,
        })),
      );
      if (rows.length) await tx.componentParameterValue.createMany({ data: rows });
    });
  }

  async removeField(fieldId: string) {
    const field = await this.prisma.categoryField.findUnique({ where: { id: fieldId } });
    if (!field) throw new NotFoundException('Field not found');
    // Drop the indexed projection rows, the stored values (so they don't linger
    // in the parameters JSON) and the field itself — atomically.
    await this.prisma.$transaction(async (tx) => {
      await tx.componentParameterValue.deleteMany({ where: { fieldId } });
      await tx.$executeRaw`
        UPDATE "Component" SET parameters = parameters - ${field.key}
        WHERE "categoryId" = ${field.categoryId}`;
      await tx.categoryField.delete({ where: { id: fieldId } });
    });
    return { id: fieldId, deleted: true };
  }

  /** Persist a new display order for a category's fields (drag-and-drop). */
  async reorderFields(categoryId: string, fieldIds: string[]) {
    await this.assertExists(categoryId);
    const fields = await this.prisma.categoryField.findMany({
      where: { categoryId },
      select: { id: true },
    });
    const owned = new Set(fields.map((f) => f.id));
    if (fieldIds.length !== owned.size || !fieldIds.every((id) => owned.has(id))) {
      throw new BadRequestException('fieldIds must list exactly this category’s fields');
    }
    await this.prisma.$transaction(
      fieldIds.map((id, i) =>
        this.prisma.categoryField.update({ where: { id }, data: { sortOrder: i } }),
      ),
    );
    return { ok: true };
  }

  private async assertExists(id: string) {
    const c = await this.prisma.category.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Category not found');
  }
}

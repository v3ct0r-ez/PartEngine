import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { TAXONOMY, type TaxonomyGroup } from '@partengine/core';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Keeps the built-in 2-level taxonomy (groups → categories with their
 * recognition fields + code prefixes) available. An empty catalog gets all of
 * it; after an update, an existing one gets only the categories that are new in
 * that version. Existing categories are never changed or removed, and each
 * built-in one is offered once (DefaultCategory), so a deleted one stays deleted.
 *
 * No demo components, locations or admin user are seeded — the user creates the
 * first admin at launch. Disable with AUTO_SEED=false.
 */
@Injectable()
export class SeedService implements OnModuleInit {
  private readonly logger = new Logger(SeedService.name);

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    if (process.env.AUTO_SEED === 'false') return;
    try {
      const added = await this.syncDefaultCategories();
      if (added.length) this.logger.log(`Added ${added.length} default categories: ${added.join(', ')}`);
    } catch (err) {
      this.logger.warn(`Seed skipped: ${(err as Error).message}`);
    }
  }

  /** Add the built-in categories never offered before; returns the slugs added. */
  async syncDefaultCategories(taxonomy: TaxonomyGroup[] = TAXONOMY): Promise<string[]> {
    const offered = new Set((await this.prisma.defaultCategory.findMany()).map((d) => d.slug));
    const pending = taxonomy
      .map((g) => ({ ...g, categories: g.categories.filter((c) => !offered.has(c.slug)) }))
      .filter((g) => g.categories.length > 0);
    if (pending.length === 0) return [];

    const added: string[] = [];
    await this.prisma.$transaction(
      async (tx) => {
        const existing = await tx.category.findMany({ select: { slug: true, name: true, isGroup: true } });
        const firstRun = offered.size === 0 && existing.length === 0;
        const slugs = new Set(existing.map((c) => c.slug));
        const names = new Set(existing.filter((c) => !c.isGroup).map((c) => c.name.trim().toLowerCase()));

        for (const group of pending) {
          // The user already made one like it: theirs stays as it is.
          const missing = group.categories.filter((c) => !slugs.has(c.slug) && !names.has(c.name.toLowerCase()));
          if (missing.length === 0) continue;
          const parentId = await this.ensureGroup(tx, group);
          let sortOrder = await this.nextOrder(tx, { parentId });
          for (const cat of missing) {
            await tx.category.create({
              data: {
                slug: cat.slug,
                name: cat.name,
                parentId,
                codePrefix: cat.codePrefix,
                isSystem: true,
                sortOrder: sortOrder++,
                fields: {
                  create: cat.fields.map((f, i) => ({
                    key: f.key,
                    label: f.label,
                    type: f.type,
                    unit: f.unit,
                    options: (f.options as object) ?? undefined,
                    required: f.required ?? false,
                    sortOrder: i,
                  })),
                },
              },
            });
            added.push(cat.slug);
          }
        }
        await tx.defaultCategory.createMany({
          data: pending.flatMap((g) => g.categories.map((c) => ({ slug: c.slug }))),
        });

        // Single-site is the common case: provision one default warehouse so the
        // user can add locations and stock immediately (multi-warehouse stays an
        // advanced option).
        if (firstRun && (await tx.warehouse.count()) === 0) {
          await tx.warehouse.create({ data: { code: 'WH1', name: 'Magazzino principale' } });
        }
      },
      { timeout: 60_000 }, // all or nothing, also on a slow disk
    );
    return added;
  }

  /** The built-in group, created if missing (or deleted by the user). */
  private async ensureGroup(tx: Prisma.TransactionClient, group: TaxonomyGroup): Promise<string> {
    let slug = group.slug;
    for (let n = 2; ; n++) {
      const found = await tx.category.findUnique({ where: { slug } });
      if (found?.isGroup) return found.id;
      if (!found) break;
      slug = `${group.slug}_${n}`; // taken by one of the user's categories
    }
    const created = await tx.category.create({
      data: {
        slug,
        name: group.name,
        isGroup: true,
        isSystem: true,
        sortOrder: await this.nextOrder(tx, { isGroup: true }),
      },
    });
    return created.id;
  }

  /** After the ones already there, so the user's order doesn't change. */
  private async nextOrder(tx: Prisma.TransactionClient, where: Prisma.CategoryWhereInput): Promise<number> {
    const last = await tx.category.aggregate({ where, _max: { sortOrder: true } });
    return (last._max.sortOrder ?? -1) + 1;
  }
}

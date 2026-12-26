-- Parameters added in 1.0.5 to the transformers, for the warehouses
-- already in use (a new one gets them from taxonomy.ts and this finds nothing).
-- Only adds: what the user changed, and every value, stays as it is.
-- Frozen once released: a later change to taxonomy.ts needs its own migration.
DO $migration$
DECLARE
  changes jsonb := $json$[
  {"slug":"transformers","before":["power","primary_voltage","secondary_voltage","secondary_current","turns_ratio","isolation_voltage"],"order":["transformer_type","power","primary_voltage","secondary_voltage","primary_current","secondary_current","turns_ratio","inductance","inductance_tolerance","leakage_inductance","primary_dcr","secondary_dcr","working_frequency","isolation_voltage","mount","case_size"],"add":[{"key":"transformer_type","label":"Tipo","type":"ENUM","options":["Rete","Elevatore","Impulsi / flyback","Segnale / audio","Corrente"]},{"key":"primary_current","label":"Corrente primario","type":"QUANTITY","unit":"A"},{"key":"inductance","label":"Induttanza primario","type":"QUANTITY","unit":"H"},{"key":"inductance_tolerance","label":"Tolleranza induttanza","type":"QUANTITY","unit":"%"},{"key":"leakage_inductance","label":"Induttanza dispersa","type":"QUANTITY","unit":"H"},{"key":"primary_dcr","label":"Resistenza primario (DCR)","type":"QUANTITY","unit":"Ω"},{"key":"secondary_dcr","label":"Resistenza secondario (DCR)","type":"QUANTITY","unit":"Ω"},{"key":"working_frequency","label":"Frequenza di lavoro","type":"QUANTITY","unit":"Hz"},{"key":"mount","label":"Montaggio","type":"ENUM","options":["SMD","THT"]},{"key":"case_size","label":"Formato","type":"STRING"}]}
]$json$;
  change jsonb;
  cat_id text;
  keys text[];
  untouched boolean;
BEGIN
  FOR change IN SELECT * FROM jsonb_array_elements(changes) LOOP
    SELECT "id" INTO cat_id FROM "Category" WHERE "slug" = change->>'slug' AND "isSystem" AND NOT "isGroup";
    CONTINUE WHEN cat_id IS NULL;

    SELECT array_agg("key" ORDER BY "sortOrder", "id") INTO keys FROM "CategoryField" WHERE "categoryId" = cat_id;
    untouched := keys = ARRAY(SELECT jsonb_array_elements_text(change->'before'));

    INSERT INTO "CategoryField" ("id", "categoryId", "key", "label", "type", "unit", "options", "sortOrder")
    SELECT gen_random_uuid()::text, cat_id, f->>'key', f->>'label', (f->>'type')::"FieldType", f->>'unit', f->'options',
      (SELECT coalesce(max("sortOrder"), -1) FROM "CategoryField" WHERE "categoryId" = cat_id) + n
    FROM jsonb_array_elements(change->'add') WITH ORDINALITY AS a(f, n)
    ON CONFLICT ("categoryId", "key") DO NOTHING;

    -- In the usual place, unless the user added, removed or moved some: then last.
    IF untouched THEN
      UPDATE "CategoryField" f SET "sortOrder" = w.pos - 1
      FROM jsonb_array_elements_text(change->'order') WITH ORDINALITY AS w(key, pos)
      WHERE f."categoryId" = cat_id AND f."key" = w.key;
    END IF;
  END LOOP;
END
$migration$;

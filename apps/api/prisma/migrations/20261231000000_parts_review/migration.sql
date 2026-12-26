-- Parameters added in 1.0.5 after going through a real warehouse part by part
-- (a new one gets them from taxonomy.ts and this finds nothing).
-- Only adds: what the user changed, and every value, stays as it is.
-- Frozen once released: a later change to taxonomy.ts needs its own migration.
DO $migration$
DECLARE
  changes jsonb := $json$[
  {"slug":"leds","before":["color","vf","if_forward","luminous_intensity","wavelength","viewing_angle","mount","footprint"],"order":["color","color_temperature","vf","if_forward","luminous_intensity","wavelength","viewing_angle","mount","footprint"],"add":[{"key":"color_temperature","label":"Temperatura del bianco","type":"QUANTITY","unit":"K"}],"options":[{"key":"color","old":["Rosso","Verde","Blu","Bianco","Giallo","Arancione","RGB","IR","UV"],"new":["Rosso","Verde","Blu","Bianco","Giallo","Arancione","RGB","RGBW","IR","UV"]}]},
  {"slug":"mosfets","before":["channel","vds","id","rds_on","vgs_th","gate_charge","power","logic_level","package"],"order":["channel","vds","id","rds_on","vgs_th","vgs_max","gate_charge","power","logic_level","package"],"add":[{"key":"vgs_max","label":"VGS max","type":"QUANTITY","unit":"V"}]},
  {"slug":"terminal_blocks","before":["positions","pitch","current_rating","voltage_rating","wire_gauge","mount"],"order":["positions","pitch","current_rating","voltage_rating","wire_gauge","connection","mount"],"add":[{"key":"connection","label":"Connessione","type":"ENUM","options":["A vite","A molla","Push-in","A leva","Estraibile"]}]},
  {"slug":"sensors","before":["measurand","interface","voltage_min","voltage_max","range","accuracy"],"order":["measurand","interface","voltage_min","voltage_max","range","accuracy","i2c_address","mount","package"],"add":[{"key":"i2c_address","label":"Indirizzo I2C","type":"STRING"},{"key":"mount","label":"Montaggio","type":"ENUM","options":["SMD","THT"]},{"key":"package","label":"Package","type":"STRING"}]},
  {"slug":"wireless_modules","before":["protocol","frequency","frequency_min","frequency_max","interface","voltage_min","voltage_max","tx_power","antenna_connector"],"order":["protocol","frequency","frequency_min","frequency_max","interface","voltage_min","voltage_max","tx_power","antenna_connector","chip","mount","case_size"],"add":[{"key":"chip","label":"Chip","type":"STRING"},{"key":"mount","label":"Montaggio","type":"ENUM","options":["SMD","THT"]},{"key":"case_size","label":"Dimensioni","type":"STRING"}]},
  {"slug":"switches","before":["type","poles","current_rating","voltage_rating","mount"],"order":["type","poles","contacts","current_rating","voltage_rating","pitch","mount"],"add":[{"key":"contacts","label":"Contatti","type":"ENUM","options":["SPST","SPDT","DPST","DPDT","3PDT","4PDT"]},{"key":"pitch","label":"Passo","type":"STRING"}]}
]$json$;
  change jsonb;
  item jsonb;
  cat_id text;
  keys text[];
  untouched boolean;
BEGIN
  FOR change IN SELECT * FROM jsonb_array_elements(changes) LOOP
    SELECT "id" INTO cat_id FROM "Category" WHERE "slug" = change->>'slug' AND "isSystem" AND NOT "isGroup";
    CONTINUE WHEN cat_id IS NULL;

    SELECT array_agg("key" ORDER BY "sortOrder", "id") INTO keys FROM "CategoryField" WHERE "categoryId" = cat_id;
    untouched := keys = ARRAY(SELECT jsonb_array_elements_text(change->'before'));

    -- Longer lists of choices, only where nobody changed them.
    FOR item IN SELECT * FROM jsonb_array_elements(coalesce(change->'options', '[]')) LOOP
      UPDATE "CategoryField" SET "options" = item->'new'
      WHERE "categoryId" = cat_id AND "key" = item->>'key' AND "type" = 'ENUM' AND "options" = item->'old';
    END LOOP;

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

-- Text pasted from a web page kept its tabs and spaces ("\tSOT-23"), so a search
-- for SOT-23 missed it. Now they are removed on saving; here from what is saved.
-- Line breaks stay, and so do the choices of a list, which must match it.
CREATE OR REPLACE FUNCTION pg_temp.tidy(t text) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT regexp_replace(regexp_replace(t, '[ \t\u00a0]+', ' ', 'g'), '^\s+|\s+$', '', 'g') $$;
UPDATE "Component" SET "name" = pg_temp.tidy("name") WHERE "name" <> pg_temp.tidy("name");
UPDATE "Component" SET "footprint" = pg_temp.tidy("footprint") WHERE "footprint" <> pg_temp.tidy("footprint");
UPDATE "Component" SET "mpn" = pg_temp.tidy("mpn") WHERE "mpn" <> pg_temp.tidy("mpn");
UPDATE "ComponentParameterValue" v SET "text" = pg_temp.tidy(v."text") FROM "CategoryField" f
WHERE f."id" = v."fieldId" AND f."type" IN ('STRING', 'TEXT') AND v."text" <> pg_temp.tidy(v."text");
UPDATE "Component" c SET "parameters" = c."parameters" || p.clean
FROM (
  SELECT x."id", jsonb_object_agg(f."key", pg_temp.tidy(x."parameters"->>f."key")) AS clean
  FROM "Component" x JOIN "CategoryField" f ON f."categoryId" = x."categoryId" AND f."type" IN ('STRING', 'TEXT')
  WHERE jsonb_typeof(x."parameters"->f."key") = 'string'
    AND x."parameters"->>f."key" <> pg_temp.tidy(x."parameters"->>f."key")
  GROUP BY x."id"
) p
WHERE p."id" = c."id";

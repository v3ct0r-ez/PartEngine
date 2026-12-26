-- Parameters added in 1.0.4 to the built-in categories, for the warehouses
-- already in use (a new one gets them from taxonomy.ts and this finds nothing).
-- Only adds: what the user changed, and every value, stays as it is.
-- Frozen once released: a later change to taxonomy.ts needs its own migration.
DO $migration$
DECLARE
  changes jsonb := $json$[
  {"slug":"capacitors","before":["capacitance","voltage","tolerance","dielectric","esr","ripple_current","polarized","mount","footprint"],"order":["capacitance","voltage","tolerance","dielectric","esr","ripple_current","polarized","mount","footprint","case_size"],"add":[{"key":"case_size","label":"Dimensioni","type":"STRING"}]},
  {"slug":"leds","before":["color","vf","if_forward","luminous_intensity","wavelength","mount","footprint"],"order":["color","vf","if_forward","luminous_intensity","wavelength","viewing_angle","mount","footprint"],"add":[{"key":"viewing_angle","label":"Angolo di visione","type":"QUANTITY","unit":"°"}]},
  {"slug":"buck_converters","before":["vin_min","vin_max","vout","iout","efficiency","fsw","enable","feedback","package"],"order":["vin_min","vin_max","vout","iout","efficiency","fsw","enable","feedback","adjustable","mount","package"],"add":[{"key":"adjustable","label":"Uscita regolabile","type":"BOOLEAN"},{"key":"mount","label":"Montaggio","type":"ENUM","options":["SMD","THT"]}]},
  {"slug":"connectors","before":["type","pins","pitch","mount","gender","current_rating","voltage_rating"],"order":["type","pins","pitch","mount","gender","current_rating","voltage_rating","wire_range"],"add":[{"key":"wire_range","label":"Sezione cavo","type":"STRING"}]},
  {"slug":"wireless_modules","before":["protocol","frequency","interface","voltage_min","voltage_max","tx_power"],"order":["protocol","frequency","frequency_min","frequency_max","interface","voltage_min","voltage_max","tx_power","antenna_connector"],"add":[{"key":"frequency_min","label":"Frequenza min","type":"QUANTITY","unit":"Hz"},{"key":"frequency_max","label":"Frequenza max","type":"QUANTITY","unit":"Hz"},{"key":"antenna_connector","label":"Connettore antenna","type":"STRING"}]},
  {"slug":"relays","before":["coil_voltage","contact_current","contact_voltage","contacts","type","mount"],"order":["coil_voltage","coil_type","contact_current","contact_voltage","contacts","type","mount"],"add":[{"key":"coil_type","label":"Alimentazione bobina","type":"ENUM","options":["AC","DC"]}]}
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

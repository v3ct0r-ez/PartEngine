-- Parameters of the built-in categories, corrected in 1.0.2, for the warehouses
-- already in use (a new one gets them from taxonomy.ts and this finds nothing).
-- What the user changed stays as it is: only lists of choices still identical to
-- the original are extended, and a parameter is replaced only if nobody edited
-- it. One that holds data is never removed.
-- Frozen: a later change to taxonomy.ts needs its own migration.
DO $migration$
DECLARE
  changes jsonb := $json$[
  {"slug":"resistors","before":["resistance","tolerance","power","technology","temp_coefficient","mount","footprint","series"],"options":[{"key":"footprint","old":["0201","0402","0603","0805","1206","1210","2010","2512","Assiale"],"new":["0201","0402","0603","0805","1206","1210","1812","2010","2512","Assiale","Radiale"]}]},
  {"slug":"trimmers","before":["resistance","tolerance","power","turns","mount"],"order":["resistance","tolerance","power","turns","mount","package"],"add":[{"key":"package","label":"Formato","type":"STRING"}]},
  {"slug":"capacitors","before":["capacitance","voltage","tolerance","dielectric","esr","ripple_current","polarized","mount","footprint"],"options":[{"key":"dielectric","old":["C0G","NP0","X5R","X7R","X8R","Y5V","Elettrolitico","Tantalio","Film","Mica"],"new":["C0G","NP0","X5R","X7R","X8R","Y5V","Elettrolitico","Tantalio","Film","Mica","Supercondensatore"]},{"key":"footprint","old":["0201","0402","0603","0805","1206","1210","2010","2512","Assiale"],"new":["0201","0402","0603","0805","1206","1210","1812","2010","2512","Assiale","Radiale","Case A","Case B","Case C","Case D"]}]},
  {"slug":"inductors","before":["inductance","current_rated","current_saturation","dcr","shielded","srf"],"order":["inductance","tolerance","current_rated","current_saturation","dcr","shielded","srf","mount","package"],"add":[{"key":"tolerance","label":"Tolleranza","type":"QUANTITY","unit":"%"},{"key":"mount","label":"Montaggio","type":"ENUM","options":["SMD","THT"]},{"key":"package","label":"Formato","type":"STRING"}]},
  {"slug":"transformers","before":["power","primary_voltage","secondary_voltage","turns_ratio","isolation_voltage"],"order":["power","primary_voltage","secondary_voltage","secondary_current","turns_ratio","isolation_voltage"],"add":[{"key":"secondary_current","label":"Corrente secondario","type":"QUANTITY","unit":"A"}]},
  {"slug":"ferrites","before":["impedance","current_rated","dcr"],"order":["impedance","current_rated","dcr","footprint"],"add":[{"key":"footprint","label":"Footprint","type":"ENUM","options":["0201","0402","0603","0805","1206","1210","1812","2010","2512","Assiale","Radiale"]}]},
  {"slug":"diodes","before":["type","vf","if_forward","vr_reverse","vz_zener","power","package"],"options":[{"key":"type","old":["Standard","Raddrizzatore","Zener","Schottky","TVS","Fast","Varicap"],"new":["Standard","Segnale","Raddrizzatore","Zener","Schottky","TVS","Fast","Varicap"]}]},
  {"slug":"leds","before":["color","vf","if_forward","luminous_intensity","wavelength","mount","footprint"],"options":[{"key":"footprint","old":["0201","0402","0603","0805","1206","1210","2010","2512","Assiale"],"new":["0201","0402","0603","0805","1206","1210","1812","2010","2512","Assiale","Radiale","2835","3528","5050","3 mm","5 mm","10 mm"]}]},
  {"slug":"thyristors","before":["type","vdrm","it_rms","igt","package"],"options":[{"key":"type","old":["TRIAC","SCR"],"new":["TRIAC","SCR","DIAC"]}]},
  {"slug":"logic_ics","before":["family","function","voltage","channels","package"],"order":["family","function","voltage_min","voltage_max","channels","package"],"add":[{"key":"voltage_min","label":"Tensione min","type":"QUANTITY","unit":"V"},{"key":"voltage_max","label":"Tensione max","type":"QUANTITY","unit":"V"}],"drop":["voltage"]},
  {"slug":"microcontrollers","before":["family","core","flash","ram","eeprom","pins","frequency","interfaces","voltage","package"],"order":["family","core","flash","ram","eeprom","pins","frequency","interfaces","voltage_min","voltage_max","package"],"add":[{"key":"voltage_min","label":"Tensione min","type":"QUANTITY","unit":"V"},{"key":"voltage_max","label":"Tensione max","type":"QUANTITY","unit":"V"}],"drop":["voltage"]},
  {"slug":"memories","before":["type","capacity","interface","voltage","package"],"order":["type","capacity","interface","voltage_min","voltage_max","package"],"add":[{"key":"voltage_min","label":"Tensione min","type":"QUANTITY","unit":"V"},{"key":"voltage_max","label":"Tensione max","type":"QUANTITY","unit":"V"}],"drop":["voltage"]},
  {"slug":"op_amps","before":["channels","gbw","slew_rate","supply_voltage","input_offset","package"],"order":["channels","gbw","slew_rate","voltage_min","voltage_max","input_offset","package"],"add":[{"key":"voltage_min","label":"Tensione min","type":"QUANTITY","unit":"V"},{"key":"voltage_max","label":"Tensione max","type":"QUANTITY","unit":"V"}],"drop":["supply_voltage"]},
  {"slug":"drivers_interfaces","before":["function","channels","voltage","data_rate","package"],"order":["function","channels","voltage_min","voltage_max","data_rate","package"],"add":[{"key":"voltage_min","label":"Tensione min","type":"QUANTITY","unit":"V"},{"key":"voltage_max","label":"Tensione max","type":"QUANTITY","unit":"V"}],"drop":["voltage"]},
  {"slug":"adc","before":["resolution","channels","sample_rate","interface","voltage","package"],"order":["resolution","channels","sample_rate","interface","voltage_min","voltage_max","package"],"add":[{"key":"voltage_min","label":"Tensione min","type":"QUANTITY","unit":"V"},{"key":"voltage_max","label":"Tensione max","type":"QUANTITY","unit":"V"}],"drop":["voltage"]},
  {"slug":"dac","before":["resolution","channels","settling_time","interface","voltage","package"],"order":["resolution","channels","settling_time","interface","voltage_min","voltage_max","package"],"add":[{"key":"voltage_min","label":"Tensione min","type":"QUANTITY","unit":"V"},{"key":"voltage_max","label":"Tensione max","type":"QUANTITY","unit":"V"}],"drop":["voltage"]},
  {"slug":"batteries","before":["chemistry","voltage","capacity","rechargeable","form_factor"],"options":[{"key":"chemistry","old":["Li-ion","LiPo","LiFePO4","NiMH","Alcalina","Piombo"],"new":["Li-ion","LiPo","LiFePO4","NiMH","NiCd","Alcalina","Litio primaria","Piombo"]}]},
  {"slug":"terminal_blocks","before":["positions","pitch","current_rating","wire_gauge"],"order":["positions","pitch","current_rating","voltage_rating","wire_gauge","mount"],"add":[{"key":"voltage_rating","label":"Tensione nominale","type":"QUANTITY","unit":"V"},{"key":"mount","label":"Montaggio","type":"ENUM","options":["SMD","THT"]}]},
  {"slug":"sensors","before":["measurand","interface","voltage","range","accuracy"],"order":["measurand","interface","voltage_min","voltage_max","range","accuracy"],"add":[{"key":"voltage_min","label":"Tensione min","type":"QUANTITY","unit":"V"},{"key":"voltage_max","label":"Tensione max","type":"QUANTITY","unit":"V"}],"drop":["voltage"],"options":[{"key":"measurand","old":["Temperatura","Umidità","Pressione","Luce","Movimento","Corrente","Gas","Distanza","IMU","Hall"],"new":["Temperatura","Umidità","Pressione","Luce","Movimento","Corrente","Gas","Distanza","IMU","Hall","Tensione","Suono","Peso","Vibrazione","Livello"]}]},
  {"slug":"wireless_modules","before":["protocol","frequency","interface","voltage","tx_power"],"order":["protocol","frequency","interface","voltage_min","voltage_max","tx_power"],"add":[{"key":"voltage_min","label":"Tensione min","type":"QUANTITY","unit":"V"},{"key":"voltage_max","label":"Tensione max","type":"QUANTITY","unit":"V"}],"drop":["voltage"],"options":[{"key":"protocol","old":["WiFi","Bluetooth","BLE","LoRa","Zigbee","NRF24","Sub-GHz"],"new":["WiFi","Bluetooth","BLE","LoRa","Zigbee","NRF24","Sub-GHz","RFID/NFC"]}]},
  {"slug":"gps_gsm_modules","before":["type","interface","voltage"],"order":["type","interface","voltage_min","voltage_max"],"add":[{"key":"voltage_min","label":"Tensione min","type":"QUANTITY","unit":"V"},{"key":"voltage_max","label":"Tensione max","type":"QUANTITY","unit":"V"}],"drop":["voltage"]},
  {"slug":"dev_boards","before":["platform","mcu","connectivity","voltage"],"order":["platform","mcu","connectivity","voltage_min","voltage_max"],"add":[{"key":"voltage_min","label":"Tensione min","type":"QUANTITY","unit":"V"},{"key":"voltage_max","label":"Tensione max","type":"QUANTITY","unit":"V"}],"drop":["voltage"]},
  {"slug":"relays","before":["coil_voltage","contact_current","contact_voltage","contacts","type","mount"],"options":[{"key":"contacts","old":["SPST","SPDT","DPST","DPDT"],"new":["SPST","SPDT","DPST","DPDT","3PDT","4PDT"]}]},
  {"slug":"push_buttons","before":["type","current_rating","actuation_force","mount"],"order":["type","current_rating","dimensions","actuation_force","mount"],"add":[{"key":"dimensions","label":"Dimensioni","type":"STRING"}]},
  {"slug":"fuses","before":["current_rating","voltage_rating","type","mount"],"order":["current_rating","voltage_rating","type","form_factor","mount"],"add":[{"key":"form_factor","label":"Formato","type":"ENUM","options":["5x20 mm","6.3x32 mm","Lama","SMD","Radiale"]}]},
  {"slug":"screws","before":["type","thread","length","material"],"order":["type","thread","length","head","drive","material"],"add":[{"key":"head","label":"Testa","type":"ENUM","options":["Cilindrica","Svasata","Bombata","Esagonale","Senza testa"]},{"key":"drive","label":"Impronta","type":"ENUM","options":["Croce","Taglio","Brugola","Torx","Esagonale"]}]}
]$json$;
  change jsonb;
  item jsonb;
  cat_id text;
  keys text[];
  untouched boolean;
  old_key text;
  old_id text;
BEGIN
  FOR change IN SELECT * FROM jsonb_array_elements(changes) LOOP
    SELECT "id" INTO cat_id FROM "Category" WHERE "slug" = change->>'slug' AND "isSystem" AND NOT "isGroup";
    CONTINUE WHEN cat_id IS NULL;

    SELECT array_agg("key" ORDER BY "sortOrder", "id") INTO keys FROM "CategoryField" WHERE "categoryId" = cat_id;
    untouched := keys = ARRAY(SELECT jsonb_array_elements_text(change->'before'));

    -- Longer lists of choices ("Axiale" was a typo for "Assiale").
    FOR item IN SELECT * FROM jsonb_array_elements(coalesce(change->'options', '[]')) LOOP
      UPDATE "CategoryField" SET "options" = item->'new'
      WHERE "categoryId" = cat_id AND "key" = item->>'key' AND "type" = 'ENUM'
        AND replace("options"::text, '"Axiale"', '"Assiale"')::jsonb = item->'old';
      IF FOUND AND item->>'key' = 'footprint' THEN
        UPDATE "Component" SET "parameters" = jsonb_set("parameters", '{footprint}', '"Assiale"')
        WHERE "categoryId" = cat_id AND "parameters"->>'footprint' = 'Axiale';
        UPDATE "Component" SET "footprint" = 'Assiale' WHERE "categoryId" = cat_id AND "footprint" = 'Axiale';
        UPDATE "ComponentParameterValue" v SET "text" = 'Assiale' FROM "CategoryField" f
        WHERE f."id" = v."fieldId" AND f."categoryId" = cat_id AND f."key" = 'footprint' AND v."text" = 'Axiale';
      END IF;
    END LOOP;

    -- One supply voltage becomes a minimum and a maximum.
    old_key := change->'drop'->>0;
    IF old_key IS NOT NULL THEN
      SELECT "id" INTO old_id FROM "CategoryField"
      WHERE "categoryId" = cat_id AND "key" = old_key AND "label" IN ('Tensione', 'Tensione alim.')
        AND "type" = 'QUANTITY' AND "unit" = 'V' AND NOT "required";
      CONTINUE WHEN old_id IS NULL;
      IF NOT EXISTS (SELECT 1 FROM "ComponentParameterValue" WHERE "fieldId" = old_id)
        AND NOT EXISTS (SELECT 1 FROM "Component" WHERE "categoryId" = cat_id AND coalesce("parameters"->>old_key, '') <> '')
      THEN
        DELETE FROM "CategoryField" WHERE "id" = old_id;
      END IF;
    END IF;

    CONTINUE WHEN change->'add' IS NULL;
    INSERT INTO "CategoryField" ("id", "categoryId", "key", "label", "type", "unit", "options", "sortOrder")
    SELECT gen_random_uuid()::text, cat_id, f->>'key', f->>'label', (f->>'type')::"FieldType", f->>'unit', f->'options',
      (SELECT coalesce(max("sortOrder"), -1) FROM "CategoryField" WHERE "categoryId" = cat_id) + n
    FROM jsonb_array_elements(change->'add') WITH ORDINALITY AS a(f, n)
    ON CONFLICT ("categoryId", "key") DO NOTHING;

    -- In the usual place, unless the user added, removed or moved some: then last.
    IF untouched THEN
      UPDATE "CategoryField" t SET "sortOrder" = o.n
      FROM (
        SELECT f."id", row_number() OVER (ORDER BY coalesce(w.pos, before_min.pos - 0.5)) - 1 AS n
        FROM "CategoryField" f
        LEFT JOIN jsonb_array_elements_text(change->'order') WITH ORDINALITY AS w(key, pos) ON w.key = f."key"
        LEFT JOIN jsonb_array_elements_text(change->'order') WITH ORDINALITY AS before_min(key, pos) ON before_min.key = 'voltage_min'
        WHERE f."categoryId" = cat_id
      ) o
      WHERE o."id" = t."id";
    END IF;
  END LOOP;

  -- A data rate is in bit/s; the numbers stay the same.
  UPDATE "CategoryField" f SET "label" = 'Velocità dati', "unit" = 'bit/s'
  FROM "Category" c
  WHERE c."id" = f."categoryId" AND c."slug" = 'drivers_interfaces' AND c."isSystem"
    AND f."key" = 'data_rate' AND f."label" = 'Data rate' AND f."unit" = 'Hz';

  -- A value written with exactly the unit of its field is that number: "10m" in
  -- metres used to be stored as 0.01, "100mA" in a field in mA as 0.1.
  UPDATE "ComponentParameterValue" v SET "numeric" = o.n
  FROM (
    -- CASE: the text must be checked before it is converted, whatever the plan.
    SELECT p."id", CASE
      WHEN right(p.raw, length(p."unit")) = p."unit"
        AND rtrim(left(p.raw, -length(p."unit"))) ~ '^[+-]?([0-9]+|[0-9]*[.,][0-9]+)$'
      THEN replace(rtrim(left(p.raw, -length(p."unit"))), ',', '.')::numeric END AS n
    FROM (
      SELECT w."id", f."unit", btrim(c."parameters"->>f."key") AS raw
      FROM "ComponentParameterValue" w
      JOIN "CategoryField" f ON f."id" = w."fieldId" AND f."type" = 'QUANTITY' AND f."unit" ~ '^[pnuµμmkMG]'
      JOIN "Component" c ON c."id" = w."componentId"
      WHERE w."numeric" IS NOT NULL
    ) p
  ) o
  WHERE o."id" = v."id" AND v."numeric" <> o.n;
END
$migration$;

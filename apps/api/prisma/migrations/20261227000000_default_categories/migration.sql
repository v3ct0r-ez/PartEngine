-- CreateTable
CREATE TABLE "DefaultCategory" (
    "slug" TEXT NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DefaultCategory_pkey" PRIMARY KEY ("slug")
);

-- A warehouse already in use received these at its first start (the list is the
-- same in 1.0.0 and 1.0.1): the ones deleted since then must not come back.
-- Frozen: categories added later belong in taxonomy.ts, not here.
INSERT INTO "DefaultCategory" ("slug")
SELECT v.slug FROM (VALUES
  ('resistors'), ('trimmers'), ('potentiometers'), ('capacitors'), ('inductors'),
  ('transformers'), ('ferrites'), ('diodes'), ('leds'), ('bjts'), ('mosfets'), ('thyristors'),
  ('logic_ics'), ('microcontrollers'), ('memories'), ('op_amps'), ('drivers_interfaces'),
  ('adc'), ('dac'), ('acdc_supplies'), ('buck_converters'), ('boost_converters'),
  ('buck_boost'), ('ldo'), ('voltage_references'), ('bms'), ('batteries'), ('connectors'),
  ('terminal_blocks'), ('cables'), ('adapters'), ('sensors'), ('wireless_modules'),
  ('gps_gsm_modules'), ('dev_boards'), ('displays'), ('optocouplers'), ('relays'), ('switches'),
  ('push_buttons'), ('fuses'), ('motors'), ('fans'), ('pcbs'), ('heatsinks'), ('enclosures'),
  ('standoffs'), ('screws'), ('heat_shrink')
) AS v(slug)
WHERE EXISTS (SELECT 1 FROM "Category");

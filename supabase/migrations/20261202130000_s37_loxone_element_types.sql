-- S37: typy znacek pro ovladaci prvky a senzory Loxone.
--
-- Doplnuje spolecne typy (org_id IS NULL) do kategorie "smart" (Smart Home),
-- podkategorie "loxone". Kresbu, obor palety a kod do legendy (L1-L11) urcuje
-- vestavena knihovna znacek podle slugu, proto se tu nenastavuji.
-- Na migraci S36 nezavisi; lze ji spustit opakovane.

INSERT INTO design_element_types (org_id, slug, name, category, subcategory, icon, default_params, sort_order)
SELECT NULL::uuid, v.slug, v.name, v.category, v.subcategory, v.icon, v.default_params, v.sort_order
FROM (VALUES
    ('loxone_touch', 'Loxone Touch', 'smart', 'loxone', 'switch', '{"brand": "Loxone", "model": "Touch"}'::jsonb, 300),
    ('loxone_touch_pure', 'Loxone Touch Pure', 'smart', 'loxone', 'switch', '{"brand": "Loxone", "model": "Touch Pure"}'::jsonb, 301),
    ('loxone_touch_pure_display', 'Loxone Touch Pure Display', 'smart', 'loxone', 'monitor', '{"brand": "Loxone", "model": "Touch Pure Display"}'::jsonb, 302),
    ('loxone_touch_pure_flex', 'Loxone Touch Pure Flex', 'smart', 'loxone', 'switch', '{"brand": "Loxone", "model": "Touch Pure Flex"}'::jsonb, 303),
    ('loxone_touch_surface', 'Loxone Touch Surface', 'smart', 'loxone', 'switch', '{"brand": "Loxone", "model": "Touch Surface"}'::jsonb, 304),
    ('loxone_touch_nightlight', 'Loxone Touch Nightlight', 'smart', 'loxone', 'switch', '{"brand": "Loxone", "model": "Touch Nightlight"}'::jsonb, 305),
    ('loxone_nfc_code_touch', 'Loxone NFC Code Touch', 'smart', 'loxone', 'lock', '{"brand": "Loxone", "model": "NFC Code Touch"}'::jsonb, 306),
    ('loxone_wall_display', 'Loxone Wall Display', 'smart', 'loxone', 'monitor', '{"brand": "Loxone", "model": "Wall Display"}'::jsonb, 307),
    ('loxone_presence', U&'Loxone senzor p\0159\00EDtomnosti', 'smart', 'loxone', 'motion_sensor', '{"brand": "Loxone", "model": "Presence Sensor"}'::jsonb, 308),
    ('loxone_motion', U&'Loxone pohybov\00FD senzor', 'smart', 'loxone', 'motion_sensor', '{"brand": "Loxone", "model": "Motion Sensor"}'::jsonb, 309),
    ('loxone_smoke_presence', U&'Loxone detektor kou\0159e a p\0159\00EDtomnosti', 'smart', 'loxone', 'smoke_sensor', '{"brand": "Loxone", "model": "Smoke & Presence Detector"}'::jsonb, 310)
) AS v(slug, name, category, subcategory, icon, default_params, sort_order)
WHERE NOT EXISTS (
  SELECT 1 FROM design_element_types t
  WHERE t.org_id IS NULL AND t.slug = v.slug
);

-- Sloupec layer (vrstva) maji jen databaze, kde probehla starsi migrace;
-- novym typum se doplni stejne jako v S36 (vrstva = kategorie).
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'design_element_types' AND column_name = 'layer'
  ) THEN
    EXECUTE 'UPDATE design_element_types SET layer = category WHERE layer IS NULL';
  END IF;
END $$;

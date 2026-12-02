-- S36: pudorysny navrhar, faze 1.
--
-- 1) projects.design_floors: patra noveho navrhare (nazev, meritko, mistnosti,
--    cesta k obrazku podkladu). Obrazky uz nejsou v databazi, lezi v ulozisti
--    "documents" pod floorplans/<id projektu>/<soubor>.
--    NULL = projekt novy navrh jeste nema. Puvodni sloupce floorplan_url,
--    floorplan_data a selection_data se nemeni (stare navrhy jsou jen ke cteni).
-- 2) design_element_types: nepovinne sloupce pro znacku, obor a kod do legendy
--    (NULL = podle vestavene knihovny znacek) a priznak is_active pro skryti
--    typu z palety.
-- 3) Doplneni 24 spolecnych typu, ktere knihovna znacek kresli a v databazi
--    dosud nebyly (napr. zasuvka 400 V, krabice, hlasice EPS).
-- 4) Uloziste: obrazky pudorysu smi cist a nahravat jen ten, kdo vidi projekt.
--
-- Skript je cely v ASCII (ceske nazvy jsou zapsane pres U&'..' sekvence), aby
-- ho slo bezpecne vlozit do SQL editoru bez ohledu na kodovani schranky.
-- Je idempotentni: lze ho spustit opakovane.

-- ---------------------------------------------------------------------------
-- 1) Patra noveho navrhare
-- ---------------------------------------------------------------------------
ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS design_floors jsonb;

COMMENT ON COLUMN projects.design_floors IS
  'Patra pudorysneho navrhare (format 2): pole objektu bez obrazku; obrazek je v ulozisti documents (imagePath). NULL = novy navrh neexistuje.';

-- ---------------------------------------------------------------------------
-- 2) Typy znacek: znacka, obor, kod do legendy, skryti z palety
-- ---------------------------------------------------------------------------
ALTER TABLE design_element_types
  ADD COLUMN IF NOT EXISTS discipline text,
  ADD COLUMN IF NOT EXISTS symbol_key text,
  ADD COLUMN IF NOT EXISTS legend_code text,
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN design_element_types.discipline IS
  'Obor v palete navrhare (sockets, switches, lights, distribution, data, security, fire, cameras, hvac_water, other). NULL = podle znacky nebo kategorie.';
COMMENT ON COLUMN design_element_types.symbol_key IS
  'Klic kreslene znacky z knihovny aplikace. NULL = znacka podle slugu.';
COMMENT ON COLUMN design_element_types.legend_code IS
  'Kratky kod do legendy (napr. Z2). NULL = kod z knihovny znacek.';
COMMENT ON COLUMN design_element_types.is_active IS
  'false = typ se nenabizi v palete navrhare (uz umistene znacky zustavaji).';

-- ---------------------------------------------------------------------------
-- 3) Chybejici spolecne typy (org_id IS NULL). Unikatni klic (org_id, slug)
--    spolecne typy nehlida (NULL), proto WHERE NOT EXISTS.
-- ---------------------------------------------------------------------------
INSERT INTO design_element_types (org_id, slug, name, category, subcategory, icon, default_params, sort_order)
SELECT NULL::uuid, v.slug, v.name, v.category, v.subcategory, v.icon, v.default_params, v.sort_order
FROM (VALUES
    ('outlet_400v', U&'Z\00E1suvka 400 V', 'elektro', 'sockets', 'zap', '{"voltage": "400V"}'::jsonb, 16),
    ('outlet_cooker', U&'V\00FDvod pro spor\00E1k', 'elektro', 'sockets', 'power', '{"type": "cooker"}'::jsonb, 17),
    ('outlet_water_heater', U&'V\00FDvod pro z\00E1sobn\00EDk tepl\00E9 vody', 'elektro', 'sockets', 'power', '{"type": "water_heater"}'::jsonb, 18),
    ('outlet_fan', U&'V\00FDvod pro ventil\00E1tor', 'elektro', 'sockets', 'fan', '{"type": "fan"}'::jsonb, 19),
    ('switch_double_toggle', U&'Dvojit\00FD st\0159\00EDdav\00FD p\0159ep\00EDna\010D', 'elektro', 'switches', 'toggle', '{"modules": 1, "type": "6+6"}'::jsonb, 25),
    ('switch_indicator', U&'Vyp\00EDna\010D se sign\00E1lkou', 'elektro', 'switches', 'switch', '{"modules": 1, "indicator": true}'::jsonb, 26),
    ('push_button', U&'Tla\010D\00EDtko', 'elektro', 'switches', 'switch', '{"modules": 1, "type": "push"}'::jsonb, 27),
    ('push_button_indicator', U&'Tla\010D\00EDtko se sign\00E1lkou', 'elektro', 'switches', 'switch', '{"modules": 1, "type": "push", "indicator": true}'::jsonb, 28),
    ('switch_blinds', U&'\017Daluziov\00FD sp\00EDna\010D', 'elektro', 'switches', 'toggle', '{"modules": 1, "type": "blinds"}'::jsonb, 29),
    ('light_linear', U&'Sv\00EDtidlo line\00E1rn\00ED', 'elektro', 'lighting', 'light_strip', '{"type": "linear"}'::jsonb, 36),
    ('meter_board', U&'Elektrom\011Brov\00FD rozvad\011B\010D', 'elektro', 'distribution', 'panel', '{"type": "meter_board"}'::jsonb, 42),
    ('junction_box', 'Krabice', 'elektro', 'distribution', 'circuit', '{"type": "junction_box"}'::jsonb, 43),
    ('branch_box', U&'Odbo\010Dn\00E1 krabice', 'elektro', 'distribution', 'circuit', '{"type": "branch_box"}'::jsonb, 44),
    ('main_earthing_bar', U&'Hlavn\00ED ochrann\00E1 p\0159\00EDpojnice', 'elektro', 'distribution', 'circuit', '{"type": "main_earthing_bar"}'::jsonb, 45),
    ('network_switch', 'Switch', 'data', 'network', 'switch_network', '{"type": "switch"}'::jsonb, 55),
    ('electric_lock', U&'Elektrick\00FD z\00E1mek', 'slaboproud', 'access', 'lock', '{"type": "electric_lock"}'::jsonb, 174),
    ('cctv_monitor', 'Monitor', 'camera', 'cctv', 'monitor', '{"type": "monitor"}'::jsonb, 66),
    ('eps_motion_ceiling', U&'Stropn\00ED detektor pohybu', 'eps', 'detectors', 'motion_sensor', '{"mount": "ceiling"}'::jsonb, 78),
    ('eps_siren_outdoor', U&'Sir\00E9na venkovn\00ED', 'eps', 'alert', 'siren', '{"outdoor": true}'::jsonb, 79),
    ('fire_panel', U&'\00DAst\0159edna EPS', 'eps', 'fire', 'control_panel', '{"system": "fire"}'::jsonb, 80),
    ('fire_smoke', U&'Kou\0159ov\00FD hl\00E1si\010D', 'eps', 'fire', 'smoke_sensor', '{"system": "fire"}'::jsonb, 81),
    ('fire_heat', U&'Teplotn\00ED hl\00E1si\010D', 'eps', 'fire', 'smoke_sensor', '{"system": "fire"}'::jsonb, 82),
    ('fire_call_point', U&'Tla\010D\00EDtkov\00FD hl\00E1si\010D', 'eps', 'fire', 'shield-alert', '{"system": "fire"}'::jsonb, 83),
    ('fire_siren', U&'Sir\00E9na EPS', 'eps', 'fire', 'siren', '{"system": "fire"}'::jsonb, 84)
) AS v(slug, name, category, subcategory, icon, default_params, sort_order)
WHERE NOT EXISTS (
  SELECT 1 FROM design_element_types t
  WHERE t.org_id IS NULL AND t.slug = v.slug
);

-- Sloupec layer (vrstva) maji jen databaze, kde probehla starsi migrace;
-- novym typum se doplni stejne jako tehdy (vrstva = kategorie).
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'design_element_types' AND column_name = 'layer'
  ) THEN
    EXECUTE 'UPDATE design_element_types SET layer = category WHERE layer IS NULL';
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4) Uloziste: obrazky pudorysu jen pro ty, kdo vidi projekt.
--    Omezujici (RESTRICTIVE) pravidlo se tyka pouze souboru
--    documents/floorplans/<id projektu>/...; ostatnich souboru se nedotkne.
--    Poddotaz na projects bezi pod pravy prihlaseneho uzivatele, takze plati
--    stejna pravidla (RLS) jako pro projekt samotny.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "s36_floorplan_images_project_access" ON storage.objects;

CREATE POLICY "s36_floorplan_images_project_access"
  ON storage.objects
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (
    bucket_id <> 'documents'
    OR name NOT LIKE 'floorplans/%'
    OR EXISTS (
      SELECT 1 FROM public.projects p
      WHERE p.id::text = split_part(storage.objects.name, '/', 2)
    )
  )
  WITH CHECK (
    bucket_id <> 'documents'
    OR name NOT LIKE 'floorplans/%'
    OR EXISTS (
      SELECT 1 FROM public.projects p
      WHERE p.id::text = split_part(storage.objects.name, '/', 2)
    )
  );

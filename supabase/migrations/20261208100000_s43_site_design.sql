/*
  # S43: Návrh na stavbě (úpravy návrhu v realizaci)

  ## 1. design_versions.kind
  Verze návrhu uložená ze stavby má kind = 'site' („Stavba N“), ostatní
  'design'. Podle toho návrhář i historie verzí ukazují, že jde o úpravu
  v realizaci.

  ## 2. projects.site_base_version_id
  Verze návrhu, se kterou se na stavbě srovnává (schválená verze). Nastaví se
  při prvním otevření návrhu na stavbě: z verze, ze které vznikla schválená
  nabídka, jinak ji vybere uživatel. Rozdíl proti ní dává vícepráce
  a méněpráce.

  ## 3. viceprace.source, viceprace.design_version_id, viceprace_items.line_key
  Průběžný návrh víceprací ze stavby (source = 'site_design') se při každém
  uložení přepočítá. design_version_id je poslední verze ze stavby, ze které
  vznikl; line_key je klíč řádku výkazu, aby šlo položky přepočítat.

  ## 4. viceprace_items: vložení a mazání pro celou firmu
  Dosud jen autor návrhu víceprací (created_by). Průběžný návrh ze stavby
  doplňuje kdokoli z firmy, proto stejné pravidlo jako u čtení a úprav (S23).

  Skript jde spustit opakovaně. Nic nemaže ani nemění stávající data.
*/

-- 1. Druh verze návrhu --------------------------------------------------------

ALTER TABLE design_versions
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'design';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'design_versions_kind_check') THEN
    ALTER TABLE design_versions
      ADD CONSTRAINT design_versions_kind_check CHECK (kind IN ('design', 'site'));
  END IF;
END $$;

-- 2. Výchozí (schválená) verze pro stavbu -----------------------------------

ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS site_base_version_id uuid
  REFERENCES design_versions(id) ON DELETE SET NULL;

-- 3. Vícepráce ze stavby ------------------------------------------------------

ALTER TABLE viceprace
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS design_version_id uuid
    REFERENCES design_versions(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_viceprace_project_source
  ON viceprace (project_id, source, status);

ALTER TABLE viceprace_items
  ADD COLUMN IF NOT EXISTS line_key text;

-- 4. Položky víceprací: vložení a mazání pro členy firmy ----------------------

DROP POLICY IF EXISTS "Authenticated users can insert viceprace items" ON viceprace_items;
DROP POLICY IF EXISTS "Authenticated users can delete viceprace items" ON viceprace_items;
DROP POLICY IF EXISTS "Org members can insert viceprace items" ON viceprace_items;
DROP POLICY IF EXISTS "Org members can delete viceprace items" ON viceprace_items;

CREATE POLICY "Org members can insert viceprace items"
  ON viceprace_items FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM viceprace v
                      WHERE v.id = viceprace_items.viceprace_id
                        AND v.organization_id = (SELECT current_org_id())));

CREATE POLICY "Org members can delete viceprace items"
  ON viceprace_items FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM viceprace v
                 WHERE v.id = viceprace_items.viceprace_id
                   AND v.organization_id = (SELECT current_org_id())));

-- Kontrola po spuštění (jen čte):
--   SELECT
--     (SELECT count(*) FROM information_schema.columns WHERE table_name = 'design_versions' AND column_name = 'kind') AS verze,
--     (SELECT count(*) FROM information_schema.columns WHERE table_name = 'projects' AND column_name = 'site_base_version_id') AS projekt,
--     (SELECT count(*) FROM information_schema.columns WHERE table_name = 'viceprace' AND column_name IN ('source', 'design_version_id')) AS viceprace,
--     (SELECT count(*) FROM information_schema.columns WHERE table_name = 'viceprace_items' AND column_name = 'line_key') AS polozky,
--     (SELECT count(*) FROM pg_policies WHERE tablename = 'viceprace_items' AND policyname LIKE 'Org members can%') AS pravidla;
--   Správně: 1, 1, 2, 1, 4.

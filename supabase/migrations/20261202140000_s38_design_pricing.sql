-- S38: pudorysny navrhar, faze 2 - vykaz a pravidla doplnku.
--
-- 1) design_pricing_rules: pravidla doplnku firmy. Rikaji, co se ke znackam
--    v pudorysu prida do nabidky samo (krabice, svorky, kabely, jisteni,
--    drobny material, prace) a v jakem mnozstvi.
-- 2) design_pricing_settings: vychozi zpusob pocitani prace a kabelu pro firmu
--    (jeden radek na firmu). Projekt si je muze prepsat.
-- 3) projects.design_pricing: volby jednoho projektu - designova rada a barva,
--    zpusob pocitani prace a kabelu, vypnute a prepsane polozky vykazu.
--    NULL = projekt pouziva vychozi hodnoty firmy.
--
-- Stavajici tabulky product_assignments, element_type_product_compatibility,
-- design_series_product_links a mounting_groups se nemeni.
--
-- Skript je cely v ASCII a je idempotentni: lze ho spustit opakovane.

-- ---------------------------------------------------------------------------
-- 1) Pravidla doplnku
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS design_pricing_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  -- Kdy se pravidlo pouzije a na co se vaze (slugy znacek, obory, produkty).
  trigger_kind text NOT NULL DEFAULT 'discipline'
    CHECK (trigger_kind IN ('element_type', 'discipline', 'product', 'frame_group', 'circuit', 'project')),
  trigger_refs text[] NOT NULL DEFAULT '{}',
  -- Nepovinna podminka (zatim se nevyhodnocuje, pripraveno pro dalsi fazi).
  condition jsonb,
  -- Do ktere sekce nabidky polozka patri.
  section text NOT NULL DEFAULT 'mounting'
    CHECK (section IN ('frames', 'mounting', 'cables', 'labor')),
  -- Co se prida: produkt z katalogu, material z ceniku, nebo vlastni polozka
  -- s cenou primo v pravidle (name, unit, unit_price, unit_cost).
  product_id uuid REFERENCES products(id) ON DELETE SET NULL,
  material_id uuid REFERENCES materials(id) ON DELETE SET NULL,
  unit text NOT NULL DEFAULT 'ks',
  unit_price numeric,
  unit_cost numeric,
  -- Jen prace: cas v hodinach na jednotku (pro pocitani "cas krat sazba").
  time_hours numeric,
  quantity_mode text NOT NULL DEFAULT 'per_piece'
    CHECK (quantity_mode IN ('per_piece', 'per_n_pieces', 'per_meter', 'percent_of_material', 'fixed')),
  quantity numeric NOT NULL DEFAULT 1,
  per_n numeric,
  -- Klic sablony z vychozi sady; brani tomu, aby se sada nacetla dvakrat.
  template_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE design_pricing_rules IS
  'Pravidla doplnku pudorysneho navrhare: co se ke znackam prida do nabidky (S38).';

CREATE INDEX IF NOT EXISTS idx_design_pricing_rules_org
  ON design_pricing_rules (organization_id, sort_order);

CREATE UNIQUE INDEX IF NOT EXISTS uq_design_pricing_rules_template
  ON design_pricing_rules (organization_id, template_key)
  WHERE template_key IS NOT NULL;

DROP TRIGGER IF EXISTS set_org_id ON design_pricing_rules;
CREATE TRIGGER set_org_id BEFORE INSERT ON design_pricing_rules
  FOR EACH ROW EXECUTE FUNCTION set_organization_id();

ALTER TABLE design_pricing_rules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "s38_pricing_rules_select" ON design_pricing_rules;
CREATE POLICY "s38_pricing_rules_select"
  ON design_pricing_rules FOR SELECT TO authenticated
  USING (organization_id = current_org_id());

DROP POLICY IF EXISTS "s38_pricing_rules_insert" ON design_pricing_rules;
CREATE POLICY "s38_pricing_rules_insert"
  ON design_pricing_rules FOR INSERT TO authenticated
  WITH CHECK (organization_id = current_org_id() AND is_full_admin());

DROP POLICY IF EXISTS "s38_pricing_rules_update" ON design_pricing_rules;
CREATE POLICY "s38_pricing_rules_update"
  ON design_pricing_rules FOR UPDATE TO authenticated
  USING (organization_id = current_org_id() AND is_full_admin())
  WITH CHECK (organization_id = current_org_id() AND is_full_admin());

DROP POLICY IF EXISTS "s38_pricing_rules_delete" ON design_pricing_rules;
CREATE POLICY "s38_pricing_rules_delete"
  ON design_pricing_rules FOR DELETE TO authenticated
  USING (organization_id = current_org_id() AND is_full_admin());

-- ---------------------------------------------------------------------------
-- 2) Vychozi nastaveni vypoctu pro firmu
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS design_pricing_settings (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  labor_mode text NOT NULL DEFAULT 'per_piece'
    CHECK (labor_mode IN ('per_piece', 'hourly', 'lump_sum')),
  hourly_rate numeric,
  hourly_cost numeric,
  lump_sum_kind text NOT NULL DEFAULT 'fixed'
    CHECK (lump_sum_kind IN ('fixed', 'percent')),
  lump_sum_value numeric,
  cable_mode text NOT NULL DEFAULT 'estimate'
    CHECK (cable_mode IN ('estimate', 'routes')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE design_pricing_settings IS
  'Vychozi zpusob pocitani prace a kabelu ve vykazu z pudorysu, jeden radek na firmu (S38).';

ALTER TABLE design_pricing_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "s38_pricing_settings_select" ON design_pricing_settings;
CREATE POLICY "s38_pricing_settings_select"
  ON design_pricing_settings FOR SELECT TO authenticated
  USING (organization_id = current_org_id());

DROP POLICY IF EXISTS "s38_pricing_settings_insert" ON design_pricing_settings;
CREATE POLICY "s38_pricing_settings_insert"
  ON design_pricing_settings FOR INSERT TO authenticated
  WITH CHECK (organization_id = current_org_id() AND is_full_admin());

DROP POLICY IF EXISTS "s38_pricing_settings_update" ON design_pricing_settings;
CREATE POLICY "s38_pricing_settings_update"
  ON design_pricing_settings FOR UPDATE TO authenticated
  USING (organization_id = current_org_id() AND is_full_admin())
  WITH CHECK (organization_id = current_org_id() AND is_full_admin());

-- ---------------------------------------------------------------------------
-- 3) Volby projektu
-- ---------------------------------------------------------------------------
ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS design_pricing jsonb;

COMMENT ON COLUMN projects.design_pricing IS
  'Volby vykazu z pudorysu: designova rada a barva, zpusob pocitani prace a kabelu, vypnute a prepsane polozky. NULL = vychozi hodnoty firmy (S38).';

/*
  # S42: Přijaté faktury – platební údaje, vytěžení a soukromé originály

  ## 1. received_invoices
  Údaje potřebné k zaplacení faktury (QR platba, hromadný příkaz do banky)
  a k dohledání dodavatele. Názvy sloupců jsou stejné jako u vydaných faktur
  (tabulka invoices):
    - variable_symbol, constant_symbol, specific_symbol
    - bank_account   účet dodavatele v českém tvaru (předčíslí-číslo/kód banky)
    - iban, swift    účet dodavatele v mezinárodním tvaru
    - currency       měna faktury (CZK, EUR, …)
    - taxable_date   DUZP
    - supplier_ico, supplier_dic  identifikace dodavatele z faktury
    - payment_method způsob úhrady podle faktury (bank_transfer, cash, card, …)
    - payment_exported_at  kdy byla faktura naposledy zařazena do hromadného
                           příkazu (ochrana před dvojí platbou)
    - extracted_at   kdy byly údaje vytěženy z originálu pomocí AI

  ## 2. suppliers
  Účet dodavatele (bank_account, iban, swift), aby se u dalších faktur
  doplnil sám.

  ## 3. Soukromé úložiště originálů faktur
  Nový bucket invoice-files (není veřejný). Soubory leží ve složce
  <organization_id>/…, číst, nahrávat a mazat je smí jen člen stejné firmy
  s oprávněním vidět faktury. Aplikace je otevírá dočasným odkazem.
  received_invoice_attachments.storage_path ukazuje do tohoto bucketu;
  starší přílohy (jen file_url do bucketu uploads) zůstávají, jak jsou.

  Skript jde spustit opakovaně. Nic nemaže ani nemění stávající data.
*/

-- 1. Přijaté faktury ---------------------------------------------------------

ALTER TABLE received_invoices
  ADD COLUMN IF NOT EXISTS variable_symbol text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS constant_symbol text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS specific_symbol text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS bank_account text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS iban text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS swift text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'CZK',
  ADD COLUMN IF NOT EXISTS taxable_date date,
  ADD COLUMN IF NOT EXISTS supplier_ico text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS supplier_dic text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'bank_transfer',
  ADD COLUMN IF NOT EXISTS payment_exported_at timestamptz,
  ADD COLUMN IF NOT EXISTS extracted_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_received_invoices_supplier_ico
  ON received_invoices (organization_id, supplier_ico)
  WHERE supplier_ico <> '';

-- 2. Dodavatelé --------------------------------------------------------------

ALTER TABLE suppliers
  ADD COLUMN IF NOT EXISTS bank_account text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS iban text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS swift text NOT NULL DEFAULT '';

-- 3. Soukromé úložiště originálů --------------------------------------------

ALTER TABLE received_invoice_attachments
  ADD COLUMN IF NOT EXISTS storage_path text;

-- Bez limitu velikosti by šlo nahrát cokoli; faktura má pár MB.
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('invoice-files', 'invoice-files', false, 26214400)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Org members can read invoice files" ON storage.objects;
CREATE POLICY "Org members can read invoice files"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'invoice-files'
    AND (storage.foldername(name))[1] = (SELECT current_org_id())::text
    AND NOT (SELECT is_portal_client_user())
    AND (SELECT has_data_permission('view_invoices'))
  );

DROP POLICY IF EXISTS "Org members can upload invoice files" ON storage.objects;
CREATE POLICY "Org members can upload invoice files"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'invoice-files'
    AND (storage.foldername(name))[1] = (SELECT current_org_id())::text
    AND NOT (SELECT is_portal_client_user())
    AND (SELECT has_data_permission('view_invoices'))
  );

DROP POLICY IF EXISTS "Org members can delete invoice files" ON storage.objects;
CREATE POLICY "Org members can delete invoice files"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'invoice-files'
    AND (storage.foldername(name))[1] = (SELECT current_org_id())::text
    AND NOT (SELECT is_portal_client_user())
    AND (SELECT has_data_permission('view_invoices'))
  );

-- Kontrola po spuštění (jen čte):
--   SELECT column_name FROM information_schema.columns
--   WHERE table_name = 'received_invoices'
--     AND column_name IN ('variable_symbol','bank_account','iban','currency','payment_exported_at');
--   SELECT id, public FROM storage.buckets WHERE id = 'invoice-files';

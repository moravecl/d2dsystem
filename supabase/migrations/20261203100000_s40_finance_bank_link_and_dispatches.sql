/*
  # S40: Finance – vazba platby na pohyb na účtu a historie odeslání dokladů

  ## 1. payments.bank_transaction_id
  Platba, která vznikla spárováním s pohybem na účtu (Finance → Banka),
  si pamatuje, ze kterého pohybu je. Díky tomu jde spárování zrušit včetně
  platby a naopak smazání platby zruší spárování. Smazání pohybu vazbu jen
  vynuluje (platbu maže aplikace při rušení spárování).

  ## 2. invoice_dispatches
  Záznam o každém odeslání dokladu nebo upomínky e-mailem: komu, kdy, kdo
  a kolikátá upomínka to byla. Přístup stejným vzorem jako u plateb:
  přes fakturu vlastní organizace.

  Skript jde spustit opakovaně. Nic nemaže ani nemění stávající data.
*/

-- 1. Vazba platby na pohyb na účtu ------------------------------------------

ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS bank_transaction_id uuid
  REFERENCES bank_transactions(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS payments_bank_transaction_id_idx
  ON payments(bank_transaction_id)
  WHERE bank_transaction_id IS NOT NULL;

-- 2. Historie odeslání dokladů a upomínek ------------------------------------

CREATE TABLE IF NOT EXISTS invoice_dispatches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'invoice' CHECK (kind IN ('invoice', 'reminder')),
  reminder_level integer NOT NULL DEFAULT 0 CHECK (reminder_level >= 0),
  to_emails text[] NOT NULL DEFAULT '{}',
  subject text NOT NULL DEFAULT '',
  sent_by uuid DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  sent_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS invoice_dispatches_invoice_id_idx
  ON invoice_dispatches(invoice_id, sent_at DESC);

ALTER TABLE invoice_dispatches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Org members can select invoice_dispatches" ON invoice_dispatches;
DROP POLICY IF EXISTS "Org members can insert invoice_dispatches" ON invoice_dispatches;
DROP POLICY IF EXISTS "Org members can delete invoice_dispatches" ON invoice_dispatches;

CREATE POLICY "Org members can select invoice_dispatches"
  ON invoice_dispatches FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM invoices i
      WHERE i.id = invoice_dispatches.invoice_id
        AND i.organization_id = (SELECT get_my_organization_id())
    )
  );

CREATE POLICY "Org members can insert invoice_dispatches"
  ON invoice_dispatches FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM invoices i
      WHERE i.id = invoice_dispatches.invoice_id
        AND i.organization_id = (SELECT get_my_organization_id())
    )
  );

-- Záznamy se neupravují (historie); smazat je smí jen člen stejné firmy,
-- prakticky se mažou spolu s fakturou (ON DELETE CASCADE).
CREATE POLICY "Org members can delete invoice_dispatches"
  ON invoice_dispatches FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM invoices i
      WHERE i.id = invoice_dispatches.invoice_id
        AND i.organization_id = (SELECT get_my_organization_id())
    )
  );

GRANT SELECT, INSERT, DELETE ON invoice_dispatches TO authenticated;

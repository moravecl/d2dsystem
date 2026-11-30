/*
  # S33: Oznámení do telefonu (web push) pro aplikaci Úkoly

  - push_subscriptions: zařízení, na kterých si uživatel oznámení zapnul
    (odběr u služby prohlížeče). Zápis přes RPC push_subscribe /
    push_unsubscribe — jedno zařízení patří vždy jen naposledy přihlášenému.
  - Trigger na notifications: notifikace úkolů (přiřazení, komentář, termín)
    se hned předá edge funkci push-send (pg_net, společné heslo z Vaultu —
    stejný vzor jako plánované joby z S12). Selhání odeslání nikdy
    nezablokuje vznik notifikace.

  Před spuštěním musí být nasazená edge funkce push-send s tajnými
  proměnnými VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT a CRON_SECRET.
*/

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  organization_id uuid REFERENCES organizations(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  label text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id);

DROP TRIGGER IF EXISTS set_org_id ON push_subscriptions;
CREATE TRIGGER set_org_id BEFORE INSERT ON push_subscriptions
  FOR EACH ROW EXECUTE FUNCTION set_organization_id();

DROP POLICY IF EXISTS "Users manage own push subscriptions" ON push_subscriptions;
CREATE POLICY "Users manage own push subscriptions" ON push_subscriptions FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- zařízení (endpoint) patří tomu, kdo se na něm přihlásil naposledy
CREATE OR REPLACE FUNCTION push_subscribe(p_endpoint text, p_p256dh text, p_auth text, p_label text DEFAULT '')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Nepřihlášený uživatel'; END IF;
  DELETE FROM push_subscriptions WHERE endpoint = p_endpoint;
  INSERT INTO push_subscriptions (user_id, organization_id, endpoint, p256dh, auth, label)
  VALUES (auth.uid(), current_org_id(), p_endpoint, p_p256dh, p_auth, COALESCE(p_label, ''));
END;
$$;

CREATE OR REPLACE FUNCTION push_unsubscribe(p_endpoint text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  DELETE FROM push_subscriptions WHERE endpoint = p_endpoint AND user_id = auth.uid();
$$;

REVOKE ALL ON FUNCTION push_subscribe(text, text, text, text) FROM public;
REVOKE ALL ON FUNCTION push_unsubscribe(text) FROM public;
GRANT EXECUTE ON FUNCTION push_subscribe(text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION push_unsubscribe(text) TO authenticated;

-- notifikace úkolu → push na zařízení adresáta
CREATE OR REPLACE FUNCTION s33_push_notification()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.entity_type = 'task'
     AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = NEW.user_id) THEN
    BEGIN
      PERFORM net.http_post(
        url := 'https://mvjteucnvvofmglsfsqc.supabase.co/functions/v1/push-send',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-cron-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret')
        ),
        body := jsonb_build_object('notification', jsonb_build_object(
          'id', NEW.id, 'user_id', NEW.user_id, 'title', NEW.title, 'body', NEW.message, 'link', NEW.link))
      );
    EXCEPTION WHEN OTHERS THEN
      NULL; -- push je doplněk; notifikace ve zvonečku musí vzniknout vždy
    END;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS s33_push ON notifications;
CREATE TRIGGER s33_push AFTER INSERT ON notifications
  FOR EACH ROW EXECUTE FUNCTION s33_push_notification();

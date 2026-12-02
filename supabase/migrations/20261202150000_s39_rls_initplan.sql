-- S39: Pravidla pristupu (RLS) vyhodnocovana jednou na dotaz
--
-- Proc: pravidla volaji pomocne funkce (current_org_id(), is_full_admin(),
-- auth.uid() a dalsi). Postgres je vola znovu pro kazdy radek, ktery dotaz
-- prochazi, a kazde volani si samo hleda firmu nebo roli uzivatele v tabulce.
-- U katalogu produktu to dela pres 120 ms na jediny dotaz (mereno na ostre
-- databazi), pri soubehu desitek dotazu pak sekundy.
--
-- Co: volani bez parametru se zabali do (SELECT ...). Postgres ho pak
-- vyhodnoti jednou na zacatku dotazu (InitPlan) a vysledek jen porovnava.
-- Vyznam pravidel se nemeni, meni se jen to, kolikrat se funkce zavola.
--
-- Bezpecnost: vse probehne v jedne transakci. Kdyby se kterekoli pravidlo
-- nepodarilo upravit, neupravi se zadne. Skript lze spustit opakovane,
-- uz upravena pravidla preskoci.
--
-- Spoustet mimo spicku: kazda upravena tabulka je na okamzik zamcena.

DO $s39$
DECLARE
  pol record;
  fn text;
  pattern text;
  replacement text;
  new_qual text;
  new_check text;
  changed integer := 0;
  total integer := 0;
  -- Funkce bez parametru, jejichz vysledek je behem jednoho dotazu stale stejny.
  helper_functions constant text[] := ARRAY[
    'public.current_org_id',
    'public.get_my_organization_id',
    'public.is_full_admin',
    'public.is_superadmin',
    'public.is_portal_client_user',
    'public.portal_client_org_id',
    'auth.uid',
    'auth.jwt'
  ];
BEGIN
  -- Kdyz je tabulka dlouho obsazena jinym dotazem, radeji skoncit nez blokovat aplikaci.
  PERFORM set_config('lock_timeout', '10s', true);

  FOR pol IN
    SELECT schemaname, tablename, policyname, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'public'
    ORDER BY tablename, policyname
  LOOP
    total := total + 1;
    new_qual := pol.qual;
    new_check := pol.with_check;

    FOREACH fn IN ARRAY helper_functions LOOP
      -- Volani, ktere jeste neni zabalene: nepredchazi mu "SELECT " a neni
      -- soucasti delsiho nazvu. Schema public se ve vypisu pravidla uvadet nemusi.
      IF fn LIKE 'public.%' THEN
        pattern := '(?<!SELECT )(?<![\w.])(?:public\.)?' || split_part(fn, '.', 2) || '\(\)';
      ELSE
        pattern := '(?<!SELECT )(?<![\w.])' || replace(fn, '.', '\.') || '\(\)';
      END IF;
      replacement := '( SELECT ' || fn || '())';
      new_qual := regexp_replace(new_qual, pattern, replacement, 'g');
      new_check := regexp_replace(new_check, pattern, replacement, 'g');
    END LOOP;

    IF new_qual IS DISTINCT FROM pol.qual OR new_check IS DISTINCT FROM pol.with_check THEN
      BEGIN
        EXECUTE 'ALTER POLICY ' || quote_ident(pol.policyname)
          || ' ON ' || quote_ident(pol.schemaname) || '.' || quote_ident(pol.tablename)
          || CASE WHEN new_qual IS NOT NULL THEN ' USING (' || new_qual || ')' ELSE '' END
          || CASE WHEN new_check IS NOT NULL THEN ' WITH CHECK (' || new_check || ')' ELSE '' END;
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'S39: pravidlo "%" na tabulce % se nepodarilo upravit (%). Nic se nezmenilo.',
          pol.policyname, pol.tablename, SQLERRM;
      END;
      changed := changed + 1;
    END IF;
  END LOOP;

  RAISE NOTICE 'S39: upraveno % z % pravidel', changed, total;
END
$s39$;

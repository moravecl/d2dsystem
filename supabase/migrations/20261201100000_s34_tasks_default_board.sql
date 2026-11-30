/*
  # S34: Úkoly = nástěnky (jedno místo místo dvou)

  Modul Úkoly v hlavním systému se sjednocuje s nástěnkami. Každá organizace
  dostane „Hlavní nástěnku", na které leží všechny úkoly, které nepatří na
  jinou nástěnku — úkoly z projektů, porad, kalendáře, asistenta…

  - task_boards.is_default: hlavní nástěnka (jedna na organizaci, nejde smazat,
    archivovat ani zneviditelnit)
  - task_lists.status_key: sloupec hlavní nástěnky odpovídá stavu úkolu
    (todo, in_progress, done, vlastní stavy). Vazba je obousměrná:
      přesun karty do sloupce  → změní se stav úkolu,
      změna stavu jinde v systému → karta se přesune do sloupce.
  - úkol založený kdekoli bez nástěnky se sám zařadí na hlavní nástěnku
  - stávající úkoly se převedou na karty; staré dokončené úkoly (z importu
    a vše nad 100 nejnovějších) se uloží do archivu nástěnky, aby sloupec
    Hotovo nebyl zahlcený — v projektech a jinde zůstávají vidět dál

  Migraci lze spustit opakovaně.
*/

ALTER TABLE task_boards ADD COLUMN IF NOT EXISTS is_default boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS ux_task_boards_default ON task_boards(organization_id) WHERE is_default;

ALTER TABLE task_lists ADD COLUMN IF NOT EXISTS status_key text;
CREATE UNIQUE INDEX IF NOT EXISTS ux_task_lists_status_key ON task_lists(board_id, status_key) WHERE status_key IS NOT NULL;

-- sloupce, se kterými převod počítá (v některých databázích už jsou)
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS import_ref text;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;

-- ============================================================ pomocné funkce
CREATE OR REPLACE FUNCTION s34_slug(p text)
RETURNS text LANGUAGE sql IMMUTABLE
AS $$
  SELECT NULLIF(trim(both '_' from regexp_replace(
    translate(lower(coalesce(p, '')), 'áäčďéěíľĺňóôöřŕšťúůüýž', 'aacdeeillnooorrstuuuyz'),
    '[^a-z0-9]+', '_', 'g')), '');
$$;

-- stavy úkolů z číselníku (Administrace → Nastavení); číselník může a nemusí být po organizacích
CREATE OR REPLACE FUNCTION s34_task_statuses(p_org uuid)
RETURNS TABLE (key text, label text, ord integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF to_regclass('public.task_statuses') IS NULL THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'task_statuses' AND column_name = 'organization_id') THEN
    RETURN QUERY EXECUTE
      'SELECT DISTINCT ON (s.key) s.key::text, s.label::text, s.sort_order::integer
         FROM task_statuses s
        WHERE s.is_active AND (s.organization_id = $1 OR s.organization_id IS NULL)
        ORDER BY s.key, (s.organization_id IS NULL), s.sort_order'
      USING p_org;
  ELSE
    RETURN QUERY EXECUTE
      'SELECT s.key::text, s.label::text, s.sort_order::integer FROM task_statuses s WHERE s.is_active';
  END IF;
END;
$$;

-- hlavní nástěnka organizace: vrátí ji, případně založí i se sloupci podle stavů úkolů
CREATE OR REPLACE FUNCTION s34_default_task_board(p_org uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_board uuid;
  r record;
BEGIN
  IF p_org IS NULL THEN RETURN NULL; END IF;

  SELECT id INTO v_board FROM task_boards WHERE organization_id = p_org AND is_default;
  IF v_board IS NULL THEN
    PERFORM set_config('s34.internal', '1', true);
    INSERT INTO task_boards (organization_id, name, description, color, visibility, is_default, position, created_by)
    VALUES (p_org, 'Hlavní nástěnka',
            'Úkoly z projektů, porad a dalších částí systému. Sloupce odpovídají stavům úkolu.',
            'blue', 'org', true, -1, NULL)
    ON CONFLICT DO NOTHING
    RETURNING id INTO v_board;
    PERFORM set_config('s34.internal', '', true);
    IF v_board IS NULL THEN
      SELECT id INTO v_board FROM task_boards WHERE organization_id = p_org AND is_default;
    END IF;
    IF v_board IS NULL THEN RETURN NULL; END IF;
  END IF;

  -- sloupec pro každý stav, který ho ještě nemá (i archivovaný sloupec se počítá — nezakládat znovu)
  FOR r IN
    SELECT s.key, s.label FROM (
      SELECT key, label, ord FROM s34_task_statuses(p_org)
      UNION ALL SELECT 'todo', 'K vyřízení', -2
      UNION ALL SELECT 'done', 'Hotovo', 100000
    ) s
    WHERE s.key IS NOT NULL AND s.key <> ''
    ORDER BY s.ord, s.key
  LOOP
    IF NOT EXISTS (SELECT 1 FROM task_lists WHERE board_id = v_board AND status_key = r.key) THEN
      INSERT INTO task_lists (organization_id, board_id, name, position, is_done_list, status_key)
      VALUES (p_org, v_board, r.label,
              (SELECT COALESCE(max(position), 0) + 1024 FROM task_lists WHERE board_id = v_board),
              r.key = 'done', r.key)
      ON CONFLICT DO NOTHING;
    END IF;
  END LOOP;

  RETURN v_board;
END;
$$;
REVOKE ALL ON FUNCTION s34_default_task_board(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION s34_default_task_board(uuid) FROM anon, authenticated;

-- volá aplikace při otevření Úkolů: hlavní nástěnka přihlášené organizace
CREATE OR REPLACE FUNCTION ensure_default_task_board()
RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  SELECT s34_default_task_board(current_org_id());
$$;
REVOKE ALL ON FUNCTION ensure_default_task_board() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ensure_default_task_board() TO authenticated;

-- ============================================================ ochrana hlavní nástěnky
CREATE OR REPLACE FUNCTION s34_guard_default_board()
RETURNS trigger LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.is_default THEN
    -- hlavní nástěnka zůstává hlavní, viditelná celé firmě a nearchivovaná
    NEW.is_default := true;
    NEW.visibility := 'org';
    NEW.is_archived := false;
  ELSIF NEW.is_default AND COALESCE(current_setting('s34.internal', true), '') <> '1' THEN
    -- příznak nastavuje jen databáze
    NEW.is_default := false;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS s34_guard_default_board ON task_boards;
CREATE TRIGGER s34_guard_default_board BEFORE INSERT OR UPDATE ON task_boards
  FOR EACH ROW EXECUTE FUNCTION s34_guard_default_board();

DROP POLICY IF EXISTS "Board access delete" ON task_boards;
CREATE POLICY "Board access delete" ON task_boards FOR DELETE TO authenticated
  USING (organization_id = current_org_id() AND NOT is_default
         AND (created_by = auth.uid() OR is_full_admin()));

-- nový sloupec na hlavní nástěnce = nový stav úkolu
CREATE OR REPLACE FUNCTION s34_list_status_key()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_base text;
  v_key text;
  n integer := 1;
BEGIN
  IF NEW.status_key IS NOT NULL
     OR NOT EXISTS (SELECT 1 FROM task_boards b WHERE b.id = NEW.board_id AND b.is_default) THEN
    RETURN NEW;
  END IF;
  v_base := COALESCE(s34_slug(NEW.name), 'sloupec');
  v_key := v_base;
  WHILE EXISTS (SELECT 1 FROM task_lists WHERE board_id = NEW.board_id AND status_key = v_key) LOOP
    n := n + 1;
    v_key := v_base || '_' || n;
  END LOOP;
  NEW.status_key := v_key;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS s34_list_status_key ON task_lists;
CREATE TRIGGER s34_list_status_key BEFORE INSERT ON task_lists
  FOR EACH ROW EXECUTE FUNCTION s34_list_status_key();

-- ============================================================ převod stávajících úkolů
DO $$
DECLARE
  o record;
  r record;
  v_board uuid;
BEGIN
  FOR o IN
    SELECT DISTINCT organization_id AS id FROM tasks
    WHERE board_id IS NULL AND NOT is_template AND organization_id IS NOT NULL
  LOOP
    v_board := s34_default_task_board(o.id);
    CONTINUE WHEN v_board IS NULL;

    -- stavy, které číselník nezná, dostanou vlastní sloupec
    FOR r IN
      SELECT DISTINCT status FROM tasks
      WHERE organization_id = o.id AND board_id IS NULL AND NOT is_template AND COALESCE(status, '') <> ''
    LOOP
      IF NOT EXISTS (SELECT 1 FROM task_lists WHERE board_id = v_board AND status_key = r.status) THEN
        INSERT INTO task_lists (organization_id, board_id, name, position, status_key)
        VALUES (o.id, v_board, initcap(replace(r.status, '_', ' ')),
                (SELECT COALESCE(max(position), 0) + 1024 FROM task_lists WHERE board_id = v_board), r.status);
      END IF;
    END LOOP;

    WITH ranked AS (
      SELECT t.id, l.id AS list_id, l.status_key,
             row_number() OVER (
               PARTITION BY l.id, (t.import_ref IS NOT NULL AND l.status_key = 'done')
               ORDER BY CASE WHEN l.status_key = 'done' THEN 0 ELSE t.sort_order END,
                        COALESCE(t.completed_at, t.created_at) DESC NULLS LAST, t.id
             ) AS rn
      FROM tasks t
      JOIN task_lists l ON l.board_id = v_board AND l.status_key = COALESCE(NULLIF(t.status, ''), 'todo')
      WHERE t.organization_id = o.id AND t.board_id IS NULL AND NOT t.is_template
    )
    UPDATE tasks t
       SET board_id = v_board,
           list_id = k.list_id,
           status = k.status_key,
           position = k.rn * 1024,
           -- staré dokončené úkoly do archivu nástěnky (v projektech a jinde zůstávají vidět)
           is_archived = t.is_archived
                         OR (k.status_key = 'done' AND (t.import_ref IS NOT NULL OR k.rn > 100))
      FROM ranked k
     WHERE t.id = k.id;
  END LOOP;
END $$;

-- ============================================================ zařazování karet
-- Spouští se PŘED s32_sync_task_card (triggery BEFORE běží podle abecedy), aby čas
-- dokončení vycházel už z výsledného stavu.
CREATE OR REPLACE FUNCTION s34_place_task_card()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_key text;
  v_target uuid;
  v_target_key text;
BEGIN
  IF COALESCE(NEW.is_template, false) THEN RETURN NEW; END IF;

  BEGIN
    -- úkol založený bez nástěnky (projekt, porada, kalendář…) patří na hlavní nástěnku
    IF TG_OP = 'INSERT' AND NEW.board_id IS NULL THEN
      NEW.board_id := s34_default_task_board(COALESCE(NEW.organization_id, current_org_id()));
      NEW.list_id := NULL;
    END IF;
    IF NEW.board_id IS NULL THEN RETURN NEW; END IF;

    -- karta přesunutá do sloupce se stavem: stav se řídí sloupcem
    IF NEW.list_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.list_id IS DISTINCT FROM OLD.list_id) THEN
      SELECT status_key INTO v_key FROM task_lists WHERE id = NEW.list_id;
      IF v_key IS NOT NULL THEN NEW.status := v_key; END IF;
      RETURN NEW;
    END IF;

    -- stav změněný jinde v systému (nebo karta bez sloupce): karta jde do sloupce toho stavu
    IF NEW.list_id IS NULL OR (TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status) THEN
      SELECT id, status_key INTO v_target, v_target_key FROM task_lists
       WHERE board_id = NEW.board_id AND status_key = NEW.status AND NOT is_archived
       LIMIT 1;
      IF v_target IS NULL AND NEW.list_id IS NULL THEN
        SELECT id, status_key INTO v_target, v_target_key FROM task_lists
         WHERE board_id = NEW.board_id AND NOT is_archived
         ORDER BY position LIMIT 1;
      END IF;
      IF v_target IS NOT NULL AND v_target IS DISTINCT FROM NEW.list_id THEN
        NEW.list_id := v_target;
        IF v_target_key IS NOT NULL THEN NEW.status := v_target_key; END IF;
        SELECT COALESCE(min(position), 2048) - 1024 INTO NEW.position
          FROM tasks WHERE list_id = v_target AND NOT is_archived;
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    -- zařazení na nástěnku nesmí nikdy zablokovat uložení úkolu
    RAISE WARNING 's34_place_task_card: %', SQLERRM;
  END;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS s32_a_place_task_card ON tasks;
CREATE TRIGGER s32_a_place_task_card BEFORE INSERT OR UPDATE ON tasks
  FOR EACH ROW EXECUTE FUNCTION s34_place_task_card();

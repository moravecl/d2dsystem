/*
  # S32: Nástěnky úkolů (náhrada Trella)

  Karta nástěnky = řádek `tasks` (stejná entita jako úkoly v projektech,
  dashboardu a kalendáři), jen navíc ví, na které nástěnce a ve kterém
  sloupci leží. Nové tabulky drží to, co úkoly dosud neuměly:

  - task_boards / task_board_members: nástěnky (viditelnost celá organizace
    nebo soukromá s vyjmenovanými členy)
  - task_lists: sloupce nástěnky (pořadí, příznak „sloupec dokončených")
  - task_labels: štítky nástěnky (na kartě jako pole label_ids)
  - task_checklists / task_checklist_items, task_comments, task_attachments
  - task_activity: historie změn na nástěnce
  - task_automations: pravidla „když → pak" (vyhodnocuje aplikace)
  - task_recurrences: opakované karty (zakládá funkce spawn_recurring_tasks
    z pg_cronu a při startu aplikace)

  Přístup: organizace přes current_org_id() + přístup k nástěnce přes
  can_access_task_board(); na `tasks` jako RESTRICTIVE politika, takže
  stávající politiky úkolů zůstávají a karty soukromých nástěnek navíc
  nevidí nikdo mimo jejich členy.

  Notifikace: přiřazení (všichni členové karty), komentář, blížící se
  termín (pg_cron denně). Importy (import_ref) notifikace neposílají.
*/

-- ============================================================ nástěnky
CREATE TABLE IF NOT EXISTS task_boards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  color text NOT NULL DEFAULT 'blue',
  visibility text NOT NULL DEFAULT 'org' CHECK (visibility IN ('org', 'private')),
  is_archived boolean NOT NULL DEFAULT false,
  position double precision NOT NULL DEFAULT 0,
  created_by uuid DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  import_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE task_boards ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_task_boards_org ON task_boards(organization_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_task_boards_import_ref ON task_boards(organization_id, import_ref);

CREATE TABLE IF NOT EXISTS task_board_members (
  board_id uuid NOT NULL REFERENCES task_boards(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  organization_id uuid REFERENCES organizations(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (board_id, user_id)
);
ALTER TABLE task_board_members ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_task_board_members_user ON task_board_members(user_id);

CREATE TABLE IF NOT EXISTS task_lists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid REFERENCES organizations(id) ON DELETE CASCADE,
  board_id uuid NOT NULL REFERENCES task_boards(id) ON DELETE CASCADE,
  name text NOT NULL,
  position double precision NOT NULL DEFAULT 0,
  is_done_list boolean NOT NULL DEFAULT false,
  is_archived boolean NOT NULL DEFAULT false,
  import_ref text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE task_lists ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_task_lists_board ON task_lists(board_id, position);
CREATE UNIQUE INDEX IF NOT EXISTS ux_task_lists_import_ref ON task_lists(organization_id, import_ref);

CREATE TABLE IF NOT EXISTS task_labels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid REFERENCES organizations(id) ON DELETE CASCADE,
  board_id uuid NOT NULL REFERENCES task_boards(id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT '',
  color text NOT NULL DEFAULT 'green',
  import_ref text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE task_labels ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_task_labels_board ON task_labels(board_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_task_labels_import_ref ON task_labels(organization_id, import_ref);

-- ============================================================ karta = úkol
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS board_id uuid REFERENCES task_boards(id) ON DELETE SET NULL;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS list_id uuid REFERENCES task_lists(id) ON DELETE SET NULL;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS position double precision NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS label_ids uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS member_ids uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS start_date date;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS due_time time;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS completed_at timestamptz;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS is_archived boolean NOT NULL DEFAULT false;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS is_template boolean NOT NULL DEFAULT false;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS cover_color text;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS cover_url text;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS checklist_total integer NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS checklist_done integer NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS comment_count integer NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS attachment_count integer NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS recurrence_parent_id uuid REFERENCES tasks(id) ON DELETE SET NULL;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS recurrence_date date;

-- dosavadní řešitel se stane prvním členem karty
UPDATE tasks SET member_ids = ARRAY[assigned_to]
WHERE assigned_to IS NOT NULL AND member_ids = '{}';

CREATE INDEX IF NOT EXISTS idx_tasks_board_list ON tasks(board_id, list_id, position) WHERE board_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_member_ids ON tasks USING gin(member_ids);
CREATE INDEX IF NOT EXISTS idx_tasks_due_open ON tasks(due_date) WHERE due_date IS NOT NULL AND status <> 'done';
CREATE UNIQUE INDEX IF NOT EXISTS ux_tasks_recurrence ON tasks(recurrence_parent_id, recurrence_date)
  WHERE recurrence_parent_id IS NOT NULL;

-- ============================================================ obsah karty
CREATE TABLE IF NOT EXISTS task_checklists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid REFERENCES organizations(id) ON DELETE CASCADE,
  task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT 'Checklist',
  position double precision NOT NULL DEFAULT 0,
  import_ref text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE task_checklists ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_task_checklists_task ON task_checklists(task_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_task_checklists_import_ref ON task_checklists(organization_id, import_ref);

CREATE TABLE IF NOT EXISTS task_checklist_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid REFERENCES organizations(id) ON DELETE CASCADE,
  checklist_id uuid NOT NULL REFERENCES task_checklists(id) ON DELETE CASCADE,
  task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  text text NOT NULL DEFAULT '',
  is_done boolean NOT NULL DEFAULT false,
  position double precision NOT NULL DEFAULT 0,
  import_ref text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE task_checklist_items ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_task_checklist_items_task ON task_checklist_items(task_id);
CREATE INDEX IF NOT EXISTS idx_task_checklist_items_cl ON task_checklist_items(checklist_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_task_checklist_items_import_ref ON task_checklist_items(organization_id, import_ref);

CREATE TABLE IF NOT EXISTS task_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid REFERENCES organizations(id) ON DELETE CASCADE,
  task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id uuid DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  author_name text NOT NULL DEFAULT '',
  body text NOT NULL,
  import_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE task_comments ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_task_comments_task ON task_comments(task_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS ux_task_comments_import_ref ON task_comments(organization_id, import_ref);

CREATE TABLE IF NOT EXISTS task_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid REFERENCES organizations(id) ON DELETE CASCADE,
  task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT '',
  url text NOT NULL,
  kind text NOT NULL DEFAULT 'file' CHECK (kind IN ('file', 'link')),
  mime text NOT NULL DEFAULT '',
  size_bytes bigint NOT NULL DEFAULT 0,
  storage_path text,
  created_by uuid DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  import_ref text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE task_attachments ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_task_attachments_task ON task_attachments(task_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_task_attachments_import_ref ON task_attachments(organization_id, import_ref);

CREATE TABLE IF NOT EXISTS task_activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid REFERENCES organizations(id) ON DELETE CASCADE,
  board_id uuid NOT NULL REFERENCES task_boards(id) ON DELETE CASCADE,
  task_id uuid REFERENCES tasks(id) ON DELETE CASCADE,
  user_id uuid DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  action text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE task_activity ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_task_activity_task ON task_activity(task_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_task_activity_board ON task_activity(board_id, created_at DESC);

CREATE TABLE IF NOT EXISTS task_automations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid REFERENCES organizations(id) ON DELETE CASCADE,
  board_id uuid NOT NULL REFERENCES task_boards(id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT '',
  trigger jsonb NOT NULL DEFAULT '{}'::jsonb,
  actions jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  position double precision NOT NULL DEFAULT 0,
  created_by uuid DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE task_automations ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_task_automations_board ON task_automations(board_id);

CREATE TABLE IF NOT EXISTS task_recurrences (
  task_id uuid PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
  organization_id uuid REFERENCES organizations(id) ON DELETE CASCADE,
  board_id uuid NOT NULL REFERENCES task_boards(id) ON DELETE CASCADE,
  freq text NOT NULL DEFAULT 'weekly' CHECK (freq IN ('daily', 'weekly', 'monthly', 'yearly')),
  interval_n integer NOT NULL DEFAULT 1 CHECK (interval_n BETWEEN 1 AND 365),
  weekdays_only boolean NOT NULL DEFAULT false,
  next_run date,
  target_list_id uuid REFERENCES task_lists(id) ON DELETE SET NULL,
  due_offset_days integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  last_run date,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE task_recurrences ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS idx_task_recurrences_next ON task_recurrences(next_run) WHERE is_active;

-- ============================================================ autofill organizace
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['task_boards', 'task_board_members', 'task_lists', 'task_labels', 'task_checklists',
                           'task_checklist_items', 'task_comments', 'task_attachments', 'task_activity',
                           'task_automations', 'task_recurrences']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS set_org_id ON %I', t);
    EXECUTE format('CREATE TRIGGER set_org_id BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION set_organization_id()', t);
  END LOOP;
END $$;

-- ============================================================ přístupové helpery
CREATE OR REPLACE FUNCTION is_task_board_member(p_board uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM task_board_members m WHERE m.board_id = p_board AND m.user_id = auth.uid());
$$;

CREATE OR REPLACE FUNCTION can_access_task_board(p_board uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM task_boards b
    WHERE b.id = p_board
      AND b.organization_id = current_org_id()
      AND (b.visibility = 'org' OR b.created_by = auth.uid()
           OR EXISTS (SELECT 1 FROM task_board_members m WHERE m.board_id = b.id AND m.user_id = auth.uid()))
  );
$$;

CREATE OR REPLACE FUNCTION can_access_task(p_task uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM tasks t
    WHERE t.id = p_task
      AND t.organization_id = current_org_id()
      AND (t.board_id IS NULL OR can_access_task_board(t.board_id))
  );
$$;

-- ============================================================ RLS
-- nástěnka: podmínky přímo na řádku (INSERT … RETURNING nesmí záviset na dotazu do téže tabulky)
DROP POLICY IF EXISTS "Board access select" ON task_boards;
CREATE POLICY "Board access select" ON task_boards FOR SELECT TO authenticated
  USING (organization_id = current_org_id()
         AND (visibility = 'org' OR created_by = auth.uid() OR is_task_board_member(id)));
DROP POLICY IF EXISTS "Board access insert" ON task_boards;
CREATE POLICY "Board access insert" ON task_boards FOR INSERT TO authenticated
  WITH CHECK (organization_id = current_org_id());
DROP POLICY IF EXISTS "Board access update" ON task_boards;
CREATE POLICY "Board access update" ON task_boards FOR UPDATE TO authenticated
  USING (organization_id = current_org_id()
         AND (visibility = 'org' OR created_by = auth.uid() OR is_task_board_member(id)))
  WITH CHECK (organization_id = current_org_id());
DROP POLICY IF EXISTS "Board access delete" ON task_boards;
CREATE POLICY "Board access delete" ON task_boards FOR DELETE TO authenticated
  USING (organization_id = current_org_id() AND (created_by = auth.uid() OR is_full_admin()));

DO $$
DECLARE t text;
BEGIN
  -- tabulky vázané na nástěnku
  FOREACH t IN ARRAY ARRAY['task_board_members', 'task_lists', 'task_labels', 'task_activity',
                           'task_automations', 'task_recurrences']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "Board scoped access" ON %I', t);
    EXECUTE format(
      'CREATE POLICY "Board scoped access" ON %I FOR ALL TO authenticated '
      'USING (organization_id = current_org_id() AND can_access_task_board(board_id)) '
      'WITH CHECK (organization_id = current_org_id() AND can_access_task_board(board_id))', t);
  END LOOP;
  -- tabulky vázané na kartu
  FOREACH t IN ARRAY ARRAY['task_checklists', 'task_checklist_items', 'task_comments', 'task_attachments']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "Task scoped access" ON %I', t);
    EXECUTE format(
      'CREATE POLICY "Task scoped access" ON %I FOR ALL TO authenticated '
      'USING (organization_id = current_org_id() AND can_access_task(task_id)) '
      'WITH CHECK (organization_id = current_org_id() AND can_access_task(task_id))', t);
  END LOOP;
END $$;

-- karty soukromých nástěnek: omezení NAD stávajícími politikami úkolů
DROP POLICY IF EXISTS "Board access restricts tasks" ON tasks;
CREATE POLICY "Board access restricts tasks" ON tasks AS RESTRICTIVE FOR ALL TO authenticated
  USING (board_id IS NULL OR can_access_task_board(board_id))
  WITH CHECK (board_id IS NULL OR can_access_task_board(board_id));

-- ============================================================ triggery karty
-- členové ↔ hlavní řešitel (assigned_to používají ostatní moduly) + čas dokončení
CREATE OR REPLACE FUNCTION s32_sync_task_card()
RETURNS trigger LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.member_ids IS NULL THEN NEW.member_ids := '{}'; END IF;
  IF NEW.label_ids IS NULL THEN NEW.label_ids := '{}'; END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.assigned_to IS NOT NULL AND NOT (NEW.assigned_to = ANY(NEW.member_ids)) THEN
      NEW.member_ids := array_prepend(NEW.assigned_to, NEW.member_ids);
    ELSIF NEW.assigned_to IS NULL AND cardinality(NEW.member_ids) > 0 THEN
      NEW.assigned_to := NEW.member_ids[1];
    END IF;
  ELSIF NEW.member_ids IS DISTINCT FROM OLD.member_ids THEN
    IF NEW.assigned_to IS NULL OR NOT (NEW.assigned_to = ANY(NEW.member_ids)) THEN
      NEW.assigned_to := NEW.member_ids[1];
    END IF;
  ELSIF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to THEN
    IF NEW.assigned_to IS NULL THEN
      NEW.member_ids := array_remove(NEW.member_ids, OLD.assigned_to);
    ELSIF NOT (NEW.assigned_to = ANY(NEW.member_ids)) THEN
      NEW.member_ids := array_prepend(NEW.assigned_to, array_remove(NEW.member_ids, OLD.assigned_to));
    END IF;
  END IF;

  IF NEW.status = 'done' THEN
    IF NEW.completed_at IS NULL THEN NEW.completed_at := now(); END IF;
  ELSE
    NEW.completed_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS s32_sync_task_card ON tasks;
CREATE TRIGGER s32_sync_task_card BEFORE INSERT OR UPDATE ON tasks
  FOR EACH ROW EXECUTE FUNCTION s32_sync_task_card();

-- počitadla na kartě (odznaky na nástěnce bez dotahování obsahu karet)
CREATE OR REPLACE FUNCTION s32_refresh_task_counts()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_task uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN v_task := OLD.task_id; ELSE v_task := NEW.task_id; END IF;
  UPDATE tasks t SET
    checklist_total = (SELECT count(*) FROM task_checklist_items i WHERE i.task_id = v_task),
    checklist_done = (SELECT count(*) FROM task_checklist_items i WHERE i.task_id = v_task AND i.is_done),
    comment_count = (SELECT count(*) FROM task_comments c WHERE c.task_id = v_task),
    attachment_count = (SELECT count(*) FROM task_attachments a WHERE a.task_id = v_task)
  WHERE t.id = v_task;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS s32_counts ON task_checklist_items;
CREATE TRIGGER s32_counts AFTER INSERT OR UPDATE OF is_done OR DELETE ON task_checklist_items
  FOR EACH ROW EXECUTE FUNCTION s32_refresh_task_counts();
DROP TRIGGER IF EXISTS s32_counts ON task_comments;
CREATE TRIGGER s32_counts AFTER INSERT OR DELETE ON task_comments
  FOR EACH ROW EXECUTE FUNCTION s32_refresh_task_counts();
DROP TRIGGER IF EXISTS s32_counts ON task_attachments;
CREATE TRIGGER s32_counts AFTER INSERT OR DELETE ON task_attachments
  FOR EACH ROW EXECUTE FUNCTION s32_refresh_task_counts();

-- ============================================================ notifikace
-- přiřazení: všichni nově přidaní členové karty (nahrazuje notify_task_assigned z S13)
CREATE OR REPLACE FUNCTION s32_notify_task_members()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_actor uuid := COALESCE(auth.uid(), NEW.created_by);
  v_link text;
  v_new uuid[];
BEGIN
  IF NEW.is_template OR NEW.is_archived THEN RETURN NEW; END IF;
  -- hromadné importy neposílají notifikace
  IF TG_OP = 'INSERT' AND NEW.import_ref IS NOT NULL THEN RETURN NEW; END IF;

  v_new := NEW.member_ids;
  IF NEW.assigned_to IS NOT NULL AND NOT (NEW.assigned_to = ANY(v_new)) THEN
    v_new := array_append(v_new, NEW.assigned_to);
  END IF;
  IF TG_OP = 'UPDATE' THEN
    v_new := ARRAY(
      SELECT u FROM unnest(v_new) AS u
      WHERE NOT (u = ANY(OLD.member_ids)) AND u IS DISTINCT FROM OLD.assigned_to
    );
  END IF;
  IF cardinality(v_new) = 0 THEN RETURN NEW; END IF;

  v_link := CASE WHEN NEW.board_id IS NOT NULL
                 THEN '/nastenky/b/' || NEW.board_id || '/c/' || NEW.id ELSE '/ukoly' END;

  INSERT INTO notifications (user_id, organization_id, type, title, message,
                             entity_type, entity_id, link, dedupe_key)
  SELECT p.id, NEW.organization_id, 'task', 'Přiřazen úkol', NEW.title,
         'task', NEW.id, v_link, 'task_assigned:' || NEW.id || ':' || p.id
  FROM profiles p
  WHERE p.id = ANY(v_new)
    AND p.id IS DISTINCT FROM v_actor
    AND NOT EXISTS (
      SELECT 1 FROM notification_preferences np
      WHERE np.user_id = p.id AND np.event_key = 'task_assigned' AND np.enabled = false)
  ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;

  INSERT INTO notification_email_queue (user_id, organization_id, event_key,
                                        title, message, link, dedupe_key)
  SELECT p.id, NEW.organization_id, 'task_assigned', 'Přiřazen úkol', NEW.title,
         v_link, 'task_assigned:' || NEW.id || ':' || p.id
  FROM profiles p
  WHERE p.id = ANY(v_new)
    AND p.id IS DISTINCT FROM v_actor
    AND EXISTS (
      SELECT 1 FROM notification_preferences np
      WHERE np.user_id = p.id AND np.event_key = 'task_assigned' AND np.email_enabled)
  ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_task_assigned ON tasks;
CREATE TRIGGER trg_notify_task_assigned
  AFTER INSERT OR UPDATE ON tasks
  FOR EACH ROW EXECUTE FUNCTION s32_notify_task_members();

-- komentář: členové karty kromě autora
CREATE OR REPLACE FUNCTION s32_notify_task_comment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  t tasks%ROWTYPE;
  v_author text;
  v_link text;
BEGIN
  IF NEW.import_ref IS NOT NULL THEN RETURN NEW; END IF;
  SELECT * INTO t FROM tasks WHERE id = NEW.task_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  SELECT COALESCE(NULLIF(display_name, ''), email) INTO v_author FROM profiles WHERE id = NEW.user_id;
  v_link := CASE WHEN t.board_id IS NOT NULL
                 THEN '/nastenky/b/' || t.board_id || '/c/' || t.id ELSE '/ukoly' END;

  INSERT INTO notifications (user_id, organization_id, type, title, message,
                             entity_type, entity_id, link, dedupe_key)
  SELECT p.id, t.organization_id, 'task', 'Komentář u úkolu: ' || t.title,
         COALESCE(v_author, 'Kolega') || ': ' || left(NEW.body, 160),
         'task', t.id, v_link, 'task_comment:' || NEW.id || ':' || p.id
  FROM profiles p
  WHERE (p.id = ANY(t.member_ids) OR p.id = t.assigned_to)
    AND p.id IS DISTINCT FROM NEW.user_id
    AND NOT EXISTS (
      SELECT 1 FROM notification_preferences np
      WHERE np.user_id = p.id AND np.event_key = 'task_comment' AND np.enabled = false)
  ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS s32_notify_comment ON task_comments;
CREATE TRIGGER s32_notify_comment AFTER INSERT ON task_comments
  FOR EACH ROW EXECUTE FUNCTION s32_notify_task_comment();

-- termíny: předem (dle preference, výchozí 1 den), v den termínu a den po termínu
CREATE OR REPLACE FUNCTION notify_tasks_due()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Europe/Prague')::date;
  v_count integer := 0;
BEGIN
  WITH targets AS (
    SELECT t.id, t.organization_id, t.title, t.due_date, t.board_id, p.id AS user_id,
           CASE WHEN t.due_date < v_today THEN 'late'
                WHEN t.due_date = v_today THEN 'today' ELSE 'soon' END AS phase,
           COALESCE(np.days_before, 1) AS days_before,
           COALESCE(np.enabled, true) AS enabled
    FROM tasks t
    JOIN profiles p ON (p.id = ANY(t.member_ids) OR p.id = t.assigned_to)
    LEFT JOIN notification_preferences np ON np.user_id = p.id AND np.event_key = 'task_due'
    WHERE t.due_date IS NOT NULL
      AND t.status IS DISTINCT FROM 'done'
      AND NOT t.is_archived AND NOT t.is_template
      AND t.due_date BETWEEN v_today - 1 AND v_today + 30
  ), ins AS (
    INSERT INTO notifications (user_id, organization_id, type, title, message,
                               entity_type, entity_id, link, dedupe_key)
    SELECT tg.user_id, tg.organization_id, 'task',
           CASE tg.phase WHEN 'late' THEN 'Úkol je po termínu'
                         WHEN 'today' THEN 'Úkol má dnes termín'
                         ELSE 'Blíží se termín úkolu' END,
           tg.title || ' — ' || to_char(tg.due_date, 'DD.MM.YYYY'),
           'task', tg.id,
           CASE WHEN tg.board_id IS NOT NULL
                THEN '/nastenky/b/' || tg.board_id || '/c/' || tg.id ELSE '/ukoly' END,
           'task_due:' || tg.id || ':' || to_char(tg.due_date, 'YYYY-MM-DD') || ':' || tg.phase
    FROM targets tg
    WHERE tg.enabled AND (tg.due_date - v_today) <= tg.days_before
    ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
    RETURNING 1
  )
  SELECT count(*) INTO v_count FROM ins;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION notify_tasks_due() FROM public;
GRANT EXECUTE ON FUNCTION notify_tasks_due() TO service_role;

-- ============================================================ opakované karty
CREATE OR REPLACE FUNCTION spawn_recurring_tasks()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  r task_recurrences%ROWTYPE;
  src tasks%ROWTYPE;
  cl task_checklists%ROWTYPE;
  v_today date := (now() AT TIME ZONE 'Europe/Prague')::date;
  v_new uuid;
  v_new_cl uuid;
  v_list uuid;
  v_pos double precision;
  v_next date;
  v_guard integer;
  v_count integer := 0;
BEGIN
  FOR r IN
    SELECT * FROM task_recurrences
    WHERE is_active AND next_run IS NOT NULL AND next_run <= v_today
      AND (auth.uid() IS NULL OR organization_id = current_org_id())
    FOR UPDATE SKIP LOCKED
  LOOP
    SELECT * INTO src FROM tasks WHERE id = r.task_id;
    IF NOT FOUND THEN CONTINUE; END IF;

    v_next := r.next_run;
    v_guard := 0;
    WHILE v_next <= v_today AND v_guard < 60 LOOP
      v_guard := v_guard + 1;
      v_list := COALESCE(r.target_list_id, src.list_id);
      IF NOT (r.weekdays_only AND EXTRACT(ISODOW FROM v_next) IN (6, 7))
         AND v_list IS NOT NULL
         AND EXISTS (SELECT 1 FROM task_lists l WHERE l.id = v_list) THEN
        SELECT COALESCE(MIN(position), 1024) - 1024 INTO v_pos
        FROM tasks WHERE list_id = v_list AND NOT is_archived;

        v_new := NULL;
        INSERT INTO tasks (organization_id, board_id, list_id, position, title, description,
                           status, priority, assigned_to, member_ids, label_ids, created_by,
                           due_date, due_time, project_id, cover_color,
                           recurrence_parent_id, recurrence_date)
        VALUES (src.organization_id, src.board_id, v_list, v_pos, src.title, src.description,
                'todo', src.priority, src.assigned_to, src.member_ids, src.label_ids, src.created_by,
                v_next + r.due_offset_days, src.due_time, src.project_id, src.cover_color,
                src.id, v_next)
        ON CONFLICT (recurrence_parent_id, recurrence_date) WHERE recurrence_parent_id IS NOT NULL
        DO NOTHING
        RETURNING id INTO v_new;

        IF v_new IS NOT NULL THEN
          v_count := v_count + 1;
          FOR cl IN SELECT * FROM task_checklists WHERE task_id = src.id ORDER BY position LOOP
            INSERT INTO task_checklists (organization_id, task_id, name, position)
            VALUES (src.organization_id, v_new, cl.name, cl.position)
            RETURNING id INTO v_new_cl;
            INSERT INTO task_checklist_items (organization_id, checklist_id, task_id, text, is_done, position)
            SELECT src.organization_id, v_new_cl, v_new, i.text, false, i.position
            FROM task_checklist_items i WHERE i.checklist_id = cl.id;
          END LOOP;
        END IF;
      END IF;

      v_next := CASE r.freq
        WHEN 'daily' THEN v_next + r.interval_n
        WHEN 'weekly' THEN v_next + 7 * r.interval_n
        WHEN 'monthly' THEN (v_next + make_interval(months => r.interval_n))::date
        WHEN 'yearly' THEN (v_next + make_interval(years => r.interval_n))::date
        ELSE v_next + 1
      END;
    END LOOP;

    UPDATE task_recurrences SET next_run = v_next, last_run = v_today WHERE task_id = r.task_id;
  END LOOP;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION spawn_recurring_tasks() FROM public;
GRANT EXECUTE ON FUNCTION spawn_recurring_tasks() TO authenticated, service_role;

-- ============================================================ plánované joby (pg_cron z S12)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'task-recurrences-daily') THEN
      PERFORM cron.unschedule('task-recurrences-daily');
    END IF;
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'task-due-reminders-daily') THEN
      PERFORM cron.unschedule('task-due-reminders-daily');
    END IF;
    PERFORM cron.schedule('task-recurrences-daily', '15 3 * * *', $job$SELECT public.spawn_recurring_tasks();$job$);
    PERFORM cron.schedule('task-due-reminders-daily', '30 5 * * *', $job$SELECT public.notify_tasks_due();$job$);
  END IF;
END $$;

-- ============================================================ realtime (živé změny mezi kolegy)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tasks', 'task_lists', 'task_labels', 'task_checklists', 'task_checklist_items',
                           'task_comments', 'task_attachments']
  LOOP
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE %I', t);
    EXCEPTION
      WHEN duplicate_object THEN NULL;
      WHEN undefined_object THEN NULL;
    END;
  END LOOP;
END $$;

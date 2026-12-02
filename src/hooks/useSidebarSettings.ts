import { useEffect, useState, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { useOrganization } from '../contexts/OrganizationContext';
import {
  ALL_SIDEBAR_ITEMS,
  DEFAULT_ORDER,
  DEFAULT_GROUPS,
  type SidebarItemDef,
  type SidebarItemSetting,
  type SidebarGroup,
} from '../lib/sidebarConfig';

export interface SidebarGroupWithItems extends SidebarGroup {
  items: (SidebarItemDef & { visible: boolean })[];
}

export function useSidebarSettings() {
  const { organization } = useOrganization();
  const [settings, setSettings] = useState<SidebarItemSetting[]>(DEFAULT_ORDER);
  const [groups, setGroups] = useState<SidebarGroup[]>(DEFAULT_GROUPS);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!organization?.id) {
      setSettings(DEFAULT_ORDER);
      setGroups(DEFAULT_GROUPS);
      setLoading(false);
      return;
    }

    const { data } = await supabase
      .from('sidebar_settings')
      .select('items, groups')
      .eq('organization_id', organization.id)
      .maybeSingle();

    if (data?.items && Array.isArray(data.items) && data.items.length > 0) {
      const saved = data.items as SidebarItemSetting[];
      const knownKeys = new Set(ALL_SIDEBAR_ITEMS.map((i) => i.key));
      const savedKeys = new Set(saved.map((s) => s.key));
      const merged = saved.filter((s) => knownKeys.has(s.key));
      ALL_SIDEBAR_ITEMS.forEach((item) => {
        if (!savedKeys.has(item.key)) {
          const defaultItem = DEFAULT_ORDER.find((d) => d.key === item.key);
          merged.push({ key: item.key, visible: true, groupId: defaultItem?.groupId || null });
        }
      });
      setSettings(merged);
    } else {
      setSettings(DEFAULT_ORDER);
    }

    if (data?.groups && Array.isArray(data.groups) && data.groups.length > 0) {
      // Drive ulozene vychozi skupiny mely nazvy bez diakritiky ("Planovani",
      // "Ostatni"). Nazev, ktery se od vychoziho lisi jen diakritikou, se
      // zobrazi spravne; vlastni prejmenovani skupiny zustava beze zmeny.
      const strip = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const saved = (data.groups as SidebarGroup[]).map((g) => {
        const def = DEFAULT_GROUPS.find((d) => d.id === g.id);
        return def && g.name !== def.name && strip(def.name) === g.name ? { ...g, name: def.name } : g;
      });
      setGroups(saved);
    } else {
      setGroups(DEFAULT_GROUPS);
    }

    setLoading(false);
  }, [organization?.id]);

  useEffect(() => {
    load();
  }, [load]);

  const save = useCallback(
    async (items: SidebarItemSetting[], grps?: SidebarGroup[]): Promise<boolean> => {
      if (!organization?.id) return false;

      const groupsToSave = grps || groups;

      // Upsert + select: UPDATE zablokovany RLS politikou nevraci chybu,
      // jen 0 radku - proto se kontroluje i to, ze se zapis skutecne provedl.
      const { data, error } = await supabase
        .from('sidebar_settings')
        .upsert(
          {
            organization_id: organization.id,
            items: items as unknown as Record<string, unknown>[],
            groups: groupsToSave as unknown as Record<string, unknown>[],
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'organization_id' },
        )
        .select('id');

      if (error || !data || data.length === 0) {
        console.error('Uložení sidebar_settings selhalo:', error);
        return false;
      }

      setSettings(items);
      setGroups(groupsToSave);
      return true;
    },
    [organization?.id, groups],
  );

  const orderedItems: (SidebarItemDef & { visible: boolean; groupId?: string | null })[] = settings
    .map((s) => {
      const def = ALL_SIDEBAR_ITEMS.find((i) => i.key === s.key);
      if (!def) return null;
      return { ...def, visible: s.visible, groupId: s.groupId };
    })
    .filter(Boolean) as (SidebarItemDef & { visible: boolean; groupId?: string | null })[];

  const groupedItems: SidebarGroupWithItems[] = (() => {
    const ungrouped = orderedItems.filter((i) => !i.groupId);
    const result: SidebarGroupWithItems[] = [];

    if (ungrouped.length > 0) {
      result.push({ id: '', name: '', description: '', items: ungrouped });
    }

    groups.forEach((g) => {
      const gItems = orderedItems.filter((i) => i.groupId === g.id);
      result.push({ ...g, items: gItems });
    });

    return result;
  })();

  return { settings, groups, orderedItems, groupedItems, loading, save, reload: load };
}

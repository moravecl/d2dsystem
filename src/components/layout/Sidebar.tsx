import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, useNavigate, useLocation } from 'react-router-dom';
import { Users, Settings, LogOut, ChevronLeft, ChevronDown, X, Star, SlidersHorizontal, Car, Cpu, Building2, Wrench, CalendarClock, ClipboardList, Box as BoxIcon, DollarSign, FileInput, Wallet, Repeat as RepeatIcon, TrendingUp, Landmark } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useSidebarSettings } from '../../hooks/useSidebarSettings';
import { usePermissions } from '../../hooks/usePermissions';
import { useUnreadEmailCount } from '../../hooks/useUnassignedEmails';
import type { ModuleKey } from '../../lib/permissions';
import { ALL_SIDEBAR_ITEMS } from '../../lib/sidebarConfig';
import {
  FAVORITES_GROUP_ID,
  loadSidebarPrefs,
  matchSidebarKey,
  recordVisit,
  saveSidebarPrefs,
  toggleCollapsed,
  topFavorites,
  type SidebarPrefs,
} from '../../lib/sidebarPrefs';

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  mobileOpen: boolean;
  onMobileClose: () => void;
}

const assetSubItems = [
  { to: '/majetek', label: 'Přehled', icon: BoxIcon, end: true },
  { to: '/majetek/vozidla', label: 'Vozový park', icon: Car },
  { to: '/majetek/zarizeni', label: 'Zařízení', icon: Cpu },
  { to: '/majetek/budovy', label: 'Budovy', icon: Building2 },
  { to: '/majetek/naradi', label: 'Nářadí a stroje', icon: Wrench },
  { to: '/majetek/terminy', label: 'Revize & Termíny', icon: CalendarClock },
  { to: '/majetek/historie', label: 'Servisní historie', icon: ClipboardList },
];

const financeSubItems = [
  { to: '/finance', label: 'Vydané faktury', icon: DollarSign, end: true },
  { to: '/finance/prijate', label: 'Přijaté faktury', icon: FileInput },
  { to: '/finance/pokladna', label: 'Pokladna', icon: Wallet },
  { to: '/finance/dodavatele', label: 'Dodavatelé', icon: Users },
  { to: '/finance/stale-naklady', label: 'Stálé náklady', icon: RepeatIcon },
  { to: '/finance/cashflow', label: 'Cashflow', icon: TrendingUp },
  { to: '/finance/banka', label: 'Banka', icon: Landmark },
];

// Kolik radku kostry ukazat, nez dorazi opravneni - odpovida bezne delce menu.
const SIDEBAR_SKELETON_ROWS = Array.from({ length: 9 });

/** Osobni nastaveni menu patri uzivateli: po zmene uctu se menu zalozi znovu. */
export default function Sidebar(props: SidebarProps) {
  const { profile } = useAuth();
  return <SidebarInner key={profile?.id ?? 'bez-uctu'} {...props} />;
}

function SidebarInner({ collapsed, onToggle, mobileOpen, onMobileClose }: SidebarProps) {
  const { profile, isAdmin, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { groupedItems, loading: settingsLoading } = useSidebarSettings();
  const { hasModule, loading: permissionsLoading } = usePermissions();
  const userId = profile?.id ?? null;

  // Osobni nastaveni menu: sbalene sekce, Oblibene a cetnost otevirani modulu.
  const [prefs, setPrefs] = useState<SidebarPrefs>(() => loadSidebarPrefs(userId));
  const prefsRef = useRef(prefs);
  const updatePrefs = useCallback((change: (current: SidebarPrefs) => SidebarPrefs) => {
    const next = change(prefsRef.current);
    prefsRef.current = next;
    setPrefs(next);
    saveSidebarPrefs(userId, next);
  }, [userId]);

  // Poradi Oblibenych se pocita ze stavu pri otevreni aplikace, aby se polozky
  // behem prace neprehazovaly pod rukou; nove poradi se projevi po obnoveni stranky.
  const [usageSnapshot] = useState(() => ({ usage: prefs.usage, at: Date.now() }));

  const lastModuleKey = useRef<string | null>(null);
  useEffect(() => {
    const key = matchSidebarKey(location.pathname, ALL_SIDEBAR_ITEMS);
    if (key && key !== lastModuleKey.current && userId) {
      updatePrefs((current) => recordVisit(current, key, Date.now()));
    }
    lastModuleKey.current = key;
  }, [location.pathname, userId, updatePrefs]);

  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const onPointer = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);
  const [assetExpanded, setAssetExpanded] = useState(location.pathname.startsWith('/majetek'));
  const [financeExpanded, setFinanceExpanded] = useState(location.pathname.startsWith('/finance'));
  const unreadEmails = useUnreadEmailCount(!permissionsLoading && hasModule('posta'));

  const handleSignOut = async () => {
    await signOut();
    navigate('/login');
  };

  const linkClass = (isActive: boolean) =>
    `flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 relative group ${
      isActive
        ? 'bg-white/[0.10] text-white'
        : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.06]'
    }`;

  const subLinkClass = (isActive: boolean) =>
    `flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-all duration-200 ${
      isActive ? 'bg-white/[0.08] text-white' : 'text-slate-500 hover:text-slate-300 hover:bg-white/[0.04]'
    }`;

  const renderExpandable = (
    key: string,
    label: string,
    Icon: React.ComponentType<{ className?: string }>,
    pathPrefix: string,
    expanded: boolean,
    setExpanded: (v: boolean) => void,
    subItems: { to: string; label: string; icon: React.ComponentType<{ className?: string }>; end?: boolean }[],
  ) => {
    const isPathActive = location.pathname.startsWith(pathPrefix);

    if (collapsed) {
      return (
        <NavLink key={key} to={pathPrefix} onClick={onMobileClose} className={({ isActive }) => linkClass(isActive)}>
          {({ isActive }) => (
            <Icon className={`w-5 h-5 shrink-0 ${isActive ? 'text-blue-400' : ''}`} />
          )}
        </NavLink>
      );
    }

    return (
      <div key={key}>
        <button onClick={() => setExpanded(!expanded)} className={`w-full ${linkClass(isPathActive)}`}>
          <Icon className={`w-5 h-5 shrink-0 ${isPathActive ? 'text-blue-400' : ''}`} />
          <span className="truncate flex-1 text-left">{label}</span>
          <ChevronDown className={`w-4 h-4 transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`} />
        </button>
        {expanded && (
          <div className="ml-3 pl-4 border-l border-white/[0.06] mt-0.5 space-y-0.5">
            {subItems.map((sub) => (
              <NavLink
                key={sub.to}
                to={sub.to}
                end={sub.end}
                onClick={onMobileClose}
                className={({ isActive }) => subLinkClass(isActive)}
              >
                <sub.icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{sub.label}</span>
              </NavLink>
            ))}
          </div>
        )}
      </div>
    );
  };

  const renderItem = (item: typeof groupedItems[number]['items'][number], plain = false) => {
    if (plain) {
      // V Oblibenych je kazdy modul obycejny odkaz, i ten, ktery se jinde rozbaluje.
      return (
        <NavLink key={`oblibene-${item.key}`} to={item.to} onClick={onMobileClose} className={({ isActive }) => linkClass(isActive)}>
          {({ isActive }) => (
            <>
              <item.icon className={`w-5 h-5 shrink-0 transition-colors ${isActive ? 'text-blue-400' : ''}`} />
              <span className="truncate flex-1">{item.label}</span>
              {item.key === 'posta' && unreadEmails > 0 && (
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-blue-500/20 text-blue-300">
                  {unreadEmails > 99 ? '99+' : unreadEmails}
                </span>
              )}
            </>
          )}
        </NavLink>
      );
    }
    if (item.key === 'majetek') {
      return renderExpandable('majetek', item.label, item.icon, '/majetek', assetExpanded, setAssetExpanded, assetSubItems);
    }
    if (item.key === 'finance') {
      return renderExpandable('finance', item.label, item.icon, '/finance', financeExpanded, setFinanceExpanded, financeSubItems);
    }

    const badge = item.key === 'posta' && unreadEmails > 0 ? unreadEmails : null;

    return (
      <NavLink key={item.to} to={item.to} onClick={onMobileClose} className={({ isActive }) => linkClass(isActive)}>
        {({ isActive }) => (
          <>
            <item.icon className={`w-5 h-5 shrink-0 transition-colors ${isActive ? 'text-blue-400' : ''}`} />
            {!collapsed && <span className="truncate flex-1">{item.label}</span>}
            {badge !== null && (
              collapsed ? (
                <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-blue-400" />
              ) : (
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-blue-500/20 text-blue-300 shrink-0">
                  {badge > 99 ? '99+' : badge}
                </span>
              )
            )}
          </>
        )}
      </NavLink>
    );
  };

  const menuLoading = permissionsLoading || settingsLoading;

  const visibleGroups = useMemo(
    () => groupedItems
      .map((group) => ({ ...group, items: group.items.filter((i) => i.visible && hasModule(i.key as ModuleKey)) }))
      .filter((group) => group.items.length > 0),
    [groupedItems, hasModule],
  );

  // Oblibene: nejpouzivanejsi moduly ze sekci (Dashboard a dalsi polozky mimo sekce uz nahore jsou).
  const favoriteItems = useMemo(() => {
    if (!prefs.favorites) return [];
    const candidates = visibleGroups.filter((group) => group.id).flatMap((group) => group.items);
    const byKey = new Map(candidates.map((item) => [item.key, item]));
    return topFavorites(usageSnapshot.usage, usageSnapshot.at, candidates.map((item) => item.key))
      .map((key) => byKey.get(key))
      .filter((item): item is NonNullable<typeof item> => !!item);
  }, [prefs.favorites, visibleGroups, usageSnapshot]);

  const collapsibleIds = [
    ...(favoriteItems.length > 0 ? [FAVORITES_GROUP_ID] : []),
    ...visibleGroups.filter((group) => group.id && group.name).map((group) => group.id),
  ];
  const allCollapsed = collapsibleIds.length > 0 && collapsibleIds.every((id) => prefs.collapsed.includes(id));

  const groupHeader = (id: string, label: React.ReactNode, isCollapsed: boolean, hasActive: boolean, badge: number | null) => (
    <button
      type="button"
      onClick={() => updatePrefs((current) => toggleCollapsed(current, id))}
      aria-expanded={!isCollapsed}
      title={isCollapsed ? 'Rozbalit sekci' : 'Sbalit sekci'}
      className="w-full flex items-center gap-2 px-3 pt-1 pb-1.5 rounded-lg text-left group/section"
    >
      <span className={`flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider transition-colors ${
        isCollapsed && hasActive ? 'text-blue-300' : 'text-slate-600 group-hover/section:text-slate-400'
      }`}>
        {label}
      </span>
      {isCollapsed && badge !== null && (
        <span className="text-[10px] font-bold px-1.5 rounded-full bg-blue-500/20 text-blue-300">{badge > 99 ? '99+' : badge}</span>
      )}
      <ChevronDown className={`w-3.5 h-3.5 ml-auto text-slate-600 group-hover/section:text-slate-400 transition-transform duration-200 ${isCollapsed ? '-rotate-90' : ''}`} />
    </button>
  );

  const sidebarContent = (
    <div className="flex flex-col h-full glass-sidebar relative overflow-hidden">
      <div className="absolute inset-0 bg-gradient-to-b from-white/[0.03] via-transparent to-transparent pointer-events-none" />
      <div className="absolute top-0 right-0 w-40 h-40 bg-[#4A7DFF]/[0.06] rounded-full blur-3xl pointer-events-none" />

      <div className="flex items-center justify-between h-16 px-3 border-b border-white/[0.06] relative z-10">
        <div className="flex items-center flex-1 min-w-0">
          <img
            src="/housesmartlogo.png"
            alt="HouseSmart"
            className={`object-contain transition-all duration-300 ${collapsed ? 'h-8 w-8' : 'h-10 w-full max-w-[180px]'}`}
          />
        </div>
        <button
          onClick={onToggle}
          className="hidden lg:flex items-center justify-center w-7 h-7 rounded-lg text-slate-500 hover:text-white hover:bg-white/[0.06] transition-all shrink-0 ml-1"
        >
          <ChevronLeft className={`w-4 h-4 transition-transform duration-300 ${collapsed ? 'rotate-180' : ''}`} />
        </button>
        <button
          onClick={onMobileClose}
          className="lg:hidden flex items-center justify-center w-7 h-7 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] shrink-0 ml-1"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 py-3 px-2.5 overflow-y-auto relative z-10">
        {menuLoading && (
          <div className="space-y-1.5" aria-hidden="true">
            {SIDEBAR_SKELETON_ROWS.map((_, i) => (
              <div key={i} className="h-[42px] rounded-xl bg-white/[0.05] animate-skeleton" />
            ))}
          </div>
        )}

        {!menuLoading && visibleGroups.map((group, gIdx) => {
          const showLabel = !!group.name && !collapsed;
          const isCollapsed = showLabel && prefs.collapsed.includes(group.id);
          const hasActive = group.items.some((item) => matchSidebarKey(location.pathname, [item]) !== null);
          const groupBadge = unreadEmails > 0 && group.items.some((item) => item.key === 'posta') ? unreadEmails : null;
          // Oblibene patri hned pod polozky mimo sekce (Dashboard), tedy pred prvni pojmenovanou sekci.
          const favoritesHere = !collapsed && favoriteItems.length > 0
            && group.id === visibleGroups.find((g) => g.id)?.id;
          const favoritesCollapsed = prefs.collapsed.includes(FAVORITES_GROUP_ID);

          return (
            <div key={group.id || `ungrouped-${gIdx}`}>
              {favoritesHere && (
                <div className={gIdx > 0 ? 'mt-3' : ''} data-tour="sidebar-favorites">
                  {groupHeader(
                    FAVORITES_GROUP_ID,
                    <><Star className="w-3 h-3" />Oblíbené</>,
                    favoritesCollapsed,
                    false,
                    null,
                  )}
                  {!favoritesCollapsed && (
                    <div className="space-y-0.5">
                      {favoriteItems.map((item) => renderItem(item, true))}
                    </div>
                  )}
                </div>
              )}
              <div className={gIdx > 0 || favoritesHere ? 'mt-3' : ''}>
                {showLabel && groupHeader(group.id, group.name, isCollapsed, hasActive, groupBadge)}
                {!showLabel && gIdx > 0 && (
                  <div className="my-2 border-t border-white/[0.06]" />
                )}
                {!isCollapsed && (
                  <div className="space-y-0.5">
                    {group.items.map((item) => renderItem(item))}
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {!menuLoading && (isAdmin || hasModule('admin')) && (
          <>
            <div className="my-2 border-t border-white/[0.06]" />
            <NavLink to="/admin" onClick={onMobileClose} className={({ isActive }) => linkClass(isActive)}>
              {({ isActive }) => (
                <>
                  <Settings className={`w-5 h-5 shrink-0 ${isActive ? 'text-blue-400' : ''}`} />
                  {!collapsed && <span>Administrace</span>}
                </>
              )}
            </NavLink>
          </>
        )}
      </nav>

      <div className="p-2.5 border-t border-white/[0.06] relative z-10">
        <div className={`flex items-center gap-3 px-2.5 py-2.5 rounded-xl hover:bg-white/[0.05] transition-colors ${collapsed ? 'justify-center' : ''}`}>
          <div className="w-9 h-9 rounded-full bg-gradient-to-br from-blue-500 to-cyan-500 flex items-center justify-center text-white text-sm font-bold shrink-0 shadow-lg shadow-blue-500/20 ring-2 ring-white/10">
            {(profile?.display_name || profile?.email || '?')[0].toUpperCase()}
          </div>
          {!collapsed && (
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold text-white truncate">{profile?.display_name || 'Uživatel'}</div>
              <div className="text-[11px] text-slate-500 truncate">{profile?.email}</div>
            </div>
          )}
          {!collapsed && (
            <div className="shrink-0" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((open) => !open)}
                aria-expanded={menuOpen}
                aria-haspopup="true"
                className="text-slate-500 hover:text-white hover:bg-white/[0.06] rounded-lg p-1.5 transition-all"
                title="Upravit menu"
                aria-label="Upravit menu"
              >
                <SlidersHorizontal className="w-4 h-4" />
              </button>
              {menuOpen && (
                <div className="absolute bottom-full left-2.5 right-2.5 mb-1 rounded-xl border border-white/10 bg-navy-800 shadow-2xl p-2 z-20">
                  <div className="px-2 pt-1 pb-2 text-[10px] font-bold uppercase tracking-wider text-slate-500">Moje menu</div>
                  <label className="flex items-start gap-2.5 px-2 py-2 rounded-lg hover:bg-white/[0.05] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={prefs.favorites}
                      onChange={(event) => updatePrefs((current) => ({ ...current, favorites: event.target.checked }))}
                      className="mt-0.5 rounded border-white/20 bg-white/[0.06]"
                    />
                    <span>
                      <span className="block text-sm font-medium text-slate-200">Oblíbené nahoře</span>
                      <span className="block text-[11px] text-slate-500 leading-snug">Moduly, které otevíráte nejčastěji, se řadí samy.</span>
                    </span>
                  </label>
                  <button
                    type="button"
                    disabled={collapsibleIds.length === 0}
                    onClick={() => updatePrefs((current) => ({
                      ...current,
                      collapsed: allCollapsed
                        ? current.collapsed.filter((id) => !collapsibleIds.includes(id))
                        : Array.from(new Set([...current.collapsed, ...collapsibleIds])),
                    }))}
                    className="w-full text-left px-2 py-2 rounded-lg text-sm font-medium text-slate-200 hover:bg-white/[0.05] disabled:opacity-40"
                  >
                    {allCollapsed ? 'Rozbalit všechny sekce' : 'Sbalit všechny sekce'}
                  </button>
                  {(isAdmin || hasModule('admin')) && (
                    <NavLink
                      to="/admin/sidebar"
                      onClick={() => { setMenuOpen(false); onMobileClose(); }}
                      className="block px-2 py-2 rounded-lg text-sm font-medium text-slate-200 hover:bg-white/[0.05]"
                    >
                      Pořadí a sekce pro celou firmu
                    </NavLink>
                  )}
                </div>
              )}
            </div>
          )}
          {!collapsed && (
            <button
              onClick={handleSignOut}
              className="text-slate-500 hover:text-white hover:bg-white/[0.06] rounded-lg p-1.5 transition-all shrink-0"
              title="Odhlásit se"
            >
              <LogOut className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 bg-black/70 backdrop-blur-sm z-40 lg:hidden animate-backdrop-enter"
          onClick={onMobileClose}
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-50 lg:z-30 transition-all duration-300 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        } ${collapsed ? 'lg:w-[72px]' : 'lg:w-64'} w-64 border-r border-white/[0.06]`}
      >
        {sidebarContent}
      </aside>
    </>
  );
}

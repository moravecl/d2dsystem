import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { ShieldX } from 'lucide-react';
import Sidebar from './Sidebar';
import Header from './Header';
import AnnouncementBanner from './AnnouncementBanner';
import { HeaderProvider, useHeader } from '../../contexts/HeaderContext';
import TourManager from '../tour/TourManager';
import { useAuth } from '../../contexts/AuthContext';
import { useOrganization } from '../../contexts/OrganizationContext';
import { useActivityTracking } from '../../hooks/useActivityTracking';
import { usePermissions } from '../../hooks/usePermissions';
import { defaultBreadcrumbs, moduleForPath } from '../../lib/routeMeta';
import { MODULE_LABELS } from '../../lib/permissions';

const APP_NAME = 'HouseSmart';

function NoModuleAccess({ moduleLabel }: { moduleLabel: string }) {
  return (
    <div className="flex items-center justify-center py-16">
      <div className="max-w-sm w-full bg-navy-800/60 rounded-2xl border border-white/[0.08] p-8 text-center">
        <div className="w-14 h-14 rounded-full bg-red-500/10 flex items-center justify-center mx-auto mb-4">
          <ShieldX className="w-7 h-7 text-red-400" />
        </div>
        <h1 className="text-lg font-bold text-white mb-2">K modulu {moduleLabel} nemáte přístup</h1>
        <p className="text-sm text-slate-400 mb-6 leading-relaxed">
          Přístup k modulům nastavuje správce v Administraci → Uživatelé a tým. Pokud modul potřebujete, požádejte ho o povolení.
        </p>
        <Link
          to="/dashboard"
          className="inline-block px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold transition"
        >
          Zpět na přehled
        </Link>
      </div>
    </div>
  );
}

function LayoutInner() {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const { config } = useHeader();
  const { profile } = useAuth();
  const { organization } = useOrganization();
  const { pathname } = useLocation();
  const { hasModule, loading: permissionsLoading } = usePermissions();
  useActivityTracking(profile?.id ?? null, organization?.id ?? null);

  // Adresa modulu, který má uživatel v menu skrytý, se nesmí dát otevřít ručním zadáním.
  // Dokud se oprávnění načítají, stránka se vykreslí (nezdržuje se načtení); data chrání databáze.
  const requiredModule = moduleForPath(pathname);
  const denied = !permissionsLoading && requiredModule !== null && requiredModule !== 'dashboard' && !hasModule(requiredModule);

  const fullBleed = !denied && (config.fullBleed ?? false);
  const hideHeader = !denied && (config.hideHeader ?? false);
  const hideSidebar = !denied && (config.hideSidebar ?? false);

  // Titulek karty prohlížeče podle otevřené stránky. Úkoly si titulek řídí samy (název nástěnky).
  const crumbs = config.breadcrumbs.length > 0 ? config.breadcrumbs : defaultBreadcrumbs(pathname);
  const pageTitle = crumbs[crumbs.length - 1]?.label ?? '';
  useEffect(() => {
    if (pathname === '/ukoly' || pathname.startsWith('/ukoly/')) return;
    document.title = pageTitle && pageTitle !== '...' ? `${pageTitle} · ${APP_NAME}` : APP_NAME;
  }, [pageTitle, pathname]);

  return (
    <div className={`relative deep-bg ${fullBleed ? 'h-screen supports-[height:100dvh]:h-[100dvh]' : 'min-h-screen'}`}>
      {!hideSidebar && (
        <Sidebar
          collapsed={collapsed}
          onToggle={() => setCollapsed(!collapsed)}
          mobileOpen={mobileOpen}
          onMobileClose={() => setMobileOpen(false)}
        />
      )}

      <div
        className={`transition-all duration-300 ${
          hideSidebar ? '' : collapsed ? 'lg:ml-[72px]' : 'lg:ml-64'
        } ${fullBleed ? 'flex flex-col h-full' : ''}`}
      >
        {!hideHeader && <Header onMenuClick={() => setMobileOpen(true)} />}
        {!hideHeader && <AnnouncementBanner />}
        <main className={fullBleed ? 'flex-1 overflow-hidden' : 'p-4 lg:p-6 animate-fade-in'}>
          {denied && requiredModule ? (
            <NoModuleAccess moduleLabel={MODULE_LABELS[requiredModule]} />
          ) : (
            <Outlet />
          )}
        </main>
      </div>

      <TourManager />
    </div>
  );
}

export default function AppLayout() {
  return (
    <HeaderProvider>
      <LayoutInner />
    </HeaderProvider>
  );
}

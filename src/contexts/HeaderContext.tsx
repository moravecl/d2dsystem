import { createContext, useContext, useState, useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

export interface HeaderAction {
  label: string;
  onClick: () => void;
  icon?: ReactNode;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
}

interface HeaderConfig {
  breadcrumbs: BreadcrumbItem[];
  primaryAction?: HeaderAction;
  secondaryAction?: HeaderAction;
  menuActions?: HeaderAction[];
  fullBleed?: boolean;
  hideHeader?: boolean;
  /** Celé okno pro stránku: bez bočního menu (návrh na stavbě). */
  hideSidebar?: boolean;
}

interface HeaderContextValue {
  config: HeaderConfig;
  setConfig: (config: HeaderConfig) => void;
}

interface HeaderStore {
  config: HeaderConfig;
  /** Nastaví záhlaví a zapamatuje si, která stránka ho nastavila. */
  setOwned: (owner: symbol, config: HeaderConfig) => void;
  /** Uklidí záhlaví, pokud ho naposledy nastavila daná stránka. */
  release: (owner: symbol) => void;
}

const EMPTY_CONFIG: HeaderConfig = { breadcrumbs: [] };

const HeaderContext = createContext<HeaderStore | undefined>(undefined);

export function HeaderProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ config: HeaderConfig; owner: symbol | null }>({
    config: EMPTY_CONFIG,
    owner: null,
  });

  const setOwned = useCallback((owner: symbol, config: HeaderConfig) => {
    setState({ config, owner });
  }, []);

  const release = useCallback((owner: symbol) => {
    setState((prev) => (prev.owner === owner ? { config: EMPTY_CONFIG, owner: null } : prev));
  }, []);

  const store = useMemo<HeaderStore>(
    () => ({ config: state.config, setOwned, release }),
    [state.config, setOwned, release],
  );

  return <HeaderContext.Provider value={store}>{children}</HeaderContext.Provider>;
}

/**
 * Záhlaví patří stránce, která ho nastavila. Když stránka zmizí, záhlaví se samo uklidí –
 * dřív zůstával název a hlavní tlačítko předchozí stránky viset na stránkách, které si
 * záhlaví nenastavují (Pošta ukazovala „Subdodavatelé / Nový subdodavatel").
 * Stránky se o úklid starat nemusí.
 */
function useOwnedHeader(store: HeaderStore | undefined): HeaderContextValue | undefined {
  const ownerRef = useRef<symbol | null>(null);
  if (ownerRef.current === null) ownerRef.current = Symbol('header-owner');
  const owner = ownerRef.current;

  const setOwned = store?.setOwned;
  const release = store?.release;

  const setConfig = useCallback(
    (config: HeaderConfig) => {
      setOwned?.(owner, config);
    },
    [setOwned, owner],
  );

  useEffect(() => {
    return () => {
      release?.(owner);
    };
  }, [release, owner]);

  const config = store?.config;
  return useMemo(
    () => (config ? { config, setConfig } : undefined),
    [config, setConfig],
  );
}

/** Pro stránky, které běží i mimo hlavní rozložení (samostatná aplikace Úkoly) — tam záhlaví není. */
export function useOptionalHeader() {
  return useOwnedHeader(useContext(HeaderContext));
}

export function useHeader() {
  const store = useContext(HeaderContext);
  const value = useOwnedHeader(store);
  if (!store || !value) throw new Error('useHeader must be used within HeaderProvider');
  return value;
}

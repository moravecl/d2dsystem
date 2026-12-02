import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Plus, Car, Cpu, Building2, Wrench, MapPin, User } from 'lucide-react';
import { useHeader } from '../../contexts/HeaderContext';
import { supabase } from '../../lib/supabase';
import ListToolbar from '../../components/ui/list/ListToolbar';
import Pagination from '../../components/ui/list/Pagination';
import EmptyState from '../../components/ui/list/EmptyState';
import { useListState } from '../../hooks/useListState';
import { paginate, type FilterSchema } from '../../lib/listState';
import { fetchAllRows } from '../../lib/fetchAll';
import { ASSET_TYPE_LABELS, computeDueStatus, dueStatusColor, dueStatusLabel } from '../../types/assets';
import AssetFormModal from '../../components/assets/AssetFormModal';
import type { Asset, AssetType, DueItem } from '../../types/assets';

interface Props {
  assetType: AssetType;
}

const typeIcon = (t: AssetType) => {
  switch (t) {
    case 'vehicle': return Car;
    case 'appliance': return Cpu;
    case 'building': return Building2;
    default: return Wrench;
  }
};

const typeGradient = (t: AssetType) => {
  switch (t) {
    case 'vehicle': return 'from-blue-500 to-blue-600';
    case 'appliance': return 'from-emerald-500 to-emerald-600';
    case 'building': return 'from-amber-500 to-amber-600';
    default: return 'from-slate-500 to-slate-600';
  }
};

/** Filtry seznamu uložené v adrese stránky (např. /majetek/vozidla?q=octavia). */
const ASSET_FILTERS = {
  q: { type: 'string' },
} satisfies FilterSchema;
// Rod se u typů liší, proto celé popisky místo skládání „Nový“ + typ.
const NEW_ASSET_LABELS: Record<AssetType, string> = {
  vehicle: 'Nové vozidlo',
  appliance: 'Nové zařízení',
  building: 'Nová budova',
  tool: 'Nové nářadí',
};
const PAGE_SIZE = 50;
/** Kolik id se posílá v jednom dotazu na termíny (delší výčet by se nevešel do adresy dotazu). */
const DUE_ID_CHUNK = 200;

/**
 * Jedna komponenta slouží čtyřem adresám (vozidla, zařízení, budovy, nářadí).
 * Klíč ji při změně druhu založí znovu, aby si každý druh pamatoval vlastní hledání.
 */
export default function AssetListPage({ assetType }: Props) {
  return <AssetList key={assetType} assetType={assetType} />;
}

function AssetList({ assetType }: Props) {
  const { setConfig } = useHeader();
  const navigate = useNavigate();
  const [assets, setAssets] = useState<(Asset & { nextDue?: DueItem })[]>([]);
  const [loading, setLoading] = useState(true);
  const list = useListState(ASSET_FILTERS, { remember: `majetek-${assetType}` });
  const search = list.values.q;
  const [showForm, setShowForm] = useState(false);

  const label = ASSET_TYPE_LABELS[assetType];
  const Icon = typeIcon(assetType);

  useEffect(() => {
    setConfig({
      breadcrumbs: [{ label: 'Majetek', href: '/majetek' }, { label }],
      primaryAction: {
        label: NEW_ASSET_LABELS[assetType],
        icon: <Plus className="w-4 h-4" />,
        onClick: () => setShowForm(true),
      },
    });
  }, [setConfig, label, assetType]);

  const loadAssets = useCallback(async () => {
    // Po částech, aby seznam nekončil na tisícím řádku.
    const { data: rows } = await fetchAllRows<Asset>((from, to) => supabase.from('assets').select('*')
      .eq('asset_type', assetType).eq('is_active', true)
      .order('name').order('id').range(from, to));

    if (rows.length > 0) {
      const ids = rows.map(a => a.id);
      const dues: DueItem[] = [];
      for (let i = 0; i < ids.length; i += DUE_ID_CHUNK) {
        const chunk = ids.slice(i, i + DUE_ID_CHUNK);
        const { data: part } = await fetchAllRows<DueItem>((from, to) => supabase.from('due_items').select('*')
          .in('asset_id', chunk).neq('status', 'completed')
          .order('due_date', { ascending: true }).order('id').range(from, to));
        dues.push(...part);
      }
      // Části přicházejí seřazené každá zvlášť; nejbližší termín se hledá přes všechny.
      dues.sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999'));

      const dueMap = new Map<string, DueItem>();
      dues.forEach(d => {
        if (!dueMap.has(d.asset_id)) dueMap.set(d.asset_id, d);
      });

      setAssets(rows.map(a => ({ ...a, nextDue: dueMap.get(a.id) })));
    } else {
      setAssets([]);
    }
    setLoading(false);
  }, [assetType]);

  useEffect(() => { loadAssets(); }, [loadAssets]);

  const filtered = assets.filter(a =>
    !search || a.name.toLowerCase().includes(search.toLowerCase()) ||
    a.code.toLowerCase().includes(search.toLowerCase()) ||
    a.manufacturer.toLowerCase().includes(search.toLowerCase()) ||
    a.license_plate.toLowerCase().includes(search.toLowerCase())
  );
  const paged = paginate(filtered, list.page, PAGE_SIZE);

  if (loading) {
    return <div className="space-y-3">{[1, 2, 3].map(i => <div key={i} className="h-16 bg-navy-800/60 rounded-xl border border-white/[0.08] animate-pulse" />)}</div>;
  }

  return (
    <div className="space-y-5">
      <ListToolbar
        search={{ value: search, onChange: (value) => list.set({ q: value }), placeholder: 'Hledat název, kód, výrobce nebo SPZ…' }}
        activeCount={list.activeCount}
        onReset={list.reset}
      />

      {filtered.length === 0 ? (
        <EmptyState
          filtered={list.activeCount > 0}
          icon={Icon}
          emptyTitle="Zatím tu není žádný majetek tohoto druhu"
          emptyHint="První položku založíte tlačítkem vpravo nahoře."
          action={{ label: `Přidat ${label.toLowerCase()}`, onClick: () => setShowForm(true) }}
          filteredTitle="Hledání neodpovídá žádný majetek"
          onReset={list.reset}
        />
      ) : (
        <div className="bg-navy-800/60 rounded-xl border border-white/[0.08] divide-y divide-white/[0.06]">
          {paged.items.map(asset => {
            const dueStatus = asset.nextDue ? computeDueStatus(asset.nextDue) : null;
            return (
              <Link key={asset.id} to={`/majetek/${asset.id}`} className="flex items-center gap-4 px-5 py-4 hover:bg-white/[0.04]/70 transition group">
                <div className={`w-10 h-10 rounded-xl bg-gradient-to-br ${typeGradient(assetType)} flex items-center justify-center shrink-0 group-hover:scale-110 transition-transform`}>
                  <Icon className="w-5 h-5 text-white" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-white">{asset.name}</span>
                    {asset.code && <span className="text-[10px] font-mono text-slate-400">{asset.code}</span>}
                  </div>
                  <div className="flex items-center gap-3 text-xs text-slate-400 mt-0.5">
                    {asset.manufacturer && <span>{asset.manufacturer} {asset.model}</span>}
                    {assetType === 'vehicle' && asset.license_plate && <span className="font-semibold text-slate-400">{asset.license_plate}</span>}
                    {assetType === 'appliance' && asset.device_type && <span>{asset.device_type}</span>}
                    {asset.location_address && <span className="flex items-center gap-0.5"><MapPin className="w-2.5 h-2.5" />{asset.location_address}</span>}
                    {asset.owner_type === 'client' && <span className="flex items-center gap-0.5"><User className="w-2.5 h-2.5" />Klient</span>}
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  {asset.warranty_until && (
                    <div className="text-right">
                      <div className="text-[10px] text-slate-400">Záruka do</div>
                      <div className="text-xs font-medium text-slate-400">{new Date(asset.warranty_until).toLocaleDateString('cs-CZ')}</div>
                    </div>
                  )}
                  {dueStatus && (
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${dueStatusColor(dueStatus)}`}>
                      {dueStatusLabel(dueStatus)}
                    </span>
                  )}
                </div>
              </Link>
            );
          })}
        </div>
      )}

      <Pagination info={paged} onPage={list.setPage} unit="položek" />

      {showForm && (
        <AssetFormModal
          defaultType={assetType}
          onClose={() => setShowForm(false)}
          onSaved={(id) => { setShowForm(false); navigate(`/majetek/${id}`); }}
        />
      )}
    </div>
  );
}

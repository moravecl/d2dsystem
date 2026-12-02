import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Star } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { describeQuantity, parsePricingRule, rulesForType, sectionName } from '../../lib/designPricing';
import type { PricingRule } from '../../lib/designPricing';
import type { DesignElementType } from '../../types/designElements';

interface Offered {
  id: string;
  name: string;
  isDefault: boolean;
}

/**
 * Přehled u značky v administraci: které produkty se pro ni nabízejí
 * a co se k ní ve výkazu přidává samo. Jen ke čtení, upravuje se
 * na stránkách Nabízené produkty a Pravidla doplňků.
 */
export default function MarkPricingInfo({ type }: { type: DesignElementType }) {
  const [offered, setOffered] = useState<Offered[]>([]);
  const [rules, setRules] = useState<PricingRule[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      const [compatRes, rulesRes] = await Promise.all([
        supabase
          .from('element_type_product_compatibility')
          .select('product_id, compatibility_type')
          .eq('element_type_id', type.id)
          .in('compatibility_type', ['recommended', 'compatible']),
        supabase.from('design_pricing_rules').select('*').eq('is_active', true).order('sort_order').order('name'),
      ]);
      const rows = (compatRes.data ?? []) as { product_id: string; compatibility_type: string }[];
      const ids = [...new Set(rows.map((r) => r.product_id))];
      const names = new Map<string, string>();
      if (ids.length > 0) {
        const { data: products } = await supabase.from('products').select('id, name').in('id', ids);
        for (const p of (products ?? []) as { id: string; name: string }[]) names.set(p.id, p.name);
      }
      if (cancelled) return;
      setOffered(
        rows
          .filter((r) => names.has(r.product_id))
          .map((r) => ({ id: r.product_id, name: names.get(r.product_id) ?? '', isDefault: r.compatibility_type === 'recommended' }))
          .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name, 'cs')),
      );
      // Chybejici tabulka (pred migraci S38) se bere jako zadna pravidla.
      setRules(rulesRes.error ? [] : rulesForType(((rulesRes.data ?? []) as Record<string, unknown>[]).map(parsePricingRule), type));
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [type]);

  if (loading) return <div className="text-xs text-slate-500">Načítám produkty a doplňky…</div>;

  return (
    <div className="space-y-4 pt-4 border-t border-white/10">
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-xs font-bold text-slate-400">Nabízené produkty</span>
          <Link to="/admin/compatibility" className="text-xs font-bold text-blue-400 hover:text-blue-300">Upravit</Link>
        </div>
        {offered.length === 0 ? (
          <p className="text-xs text-slate-500">
            Žádné. Ve výkazu se produkt vybere z celého katalogu, nebo ho dosadí designová řada projektu.
          </p>
        ) : (
          <ul className="space-y-1">
            {offered.map((product) => (
              <li key={product.id} className="flex items-center gap-2 text-sm text-slate-200">
                {product.isDefault
                  ? <Star className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-label="Výchozí produkt" />
                  : <span className="w-3.5 shrink-0" />}
                <span className="truncate">{product.name}</span>
                {product.isDefault && <span className="text-[10px] font-bold text-amber-400">výchozí</span>}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-xs font-bold text-slate-400">Co se k ní přidává</span>
          <Link to="/admin/pricing-rules" className="text-xs font-bold text-blue-400 hover:text-blue-300">Pravidla doplňků</Link>
        </div>
        {rules.length === 0 ? (
          <p className="text-xs text-slate-500">Žádné zapnuté pravidlo se této značky netýká.</p>
        ) : (
          <ul className="space-y-1">
            {rules.map((rule) => (
              <li key={rule.id} className="flex items-baseline justify-between gap-3 text-sm">
                <span className="text-slate-200 truncate">{rule.name}</span>
                <span className="text-xs text-slate-500 whitespace-nowrap">{describeQuantity(rule)} · {sectionName(rule.section)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

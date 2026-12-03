import { useState } from 'react';
import { FileUp, Trash2 } from 'lucide-react';
import type { Floor } from '../../hooks/useProjectState';
import type { ImportedFloorPage } from '../../lib/floorImport';
import { UNDERLAY_MODES, type UnderlayMode } from '../../lib/designWizard/roomStandards';
import FloorImportDialog from '../editor/FloorImportDialog';
import { card, choiceClass, input } from './ui';

interface Props {
  floors: Floor[];
  underlay: UnderlayMode;
  onUnderlay: (mode: UnderlayMode) => void;
  /** Nahraje stránky a založí z nich patra. Chybu vyhazuje, dialog ji ukáže. */
  onImport: (pages: ImportedFloorPage[]) => Promise<void>;
  onRename: (floorId: string, name: string) => void;
  onRemove: (floor: Floor) => void;
}

/** Krok 1: nahrání půdorysů a volba, jak naložit s tím, co už ve výkresu je. */
export default function StepUnderlay({ floors, underlay, onUnderlay, onImport, onRename, onRemove }: Props) {
  const [importOpen, setImportOpen] = useState(false);
  const withImage = floors.filter((f) => f.floorplanImg);

  return (
    <div className="space-y-6 max-w-5xl">
      <section>
        <h2 className="text-lg font-extrabold text-white">Půdorysy</h2>
        <p className="text-sm text-slate-400 mt-1">
          Nahrajte výkres každého patra jako PDF nebo obrázek. U PDF z projekčního programu průvodce rovnou zná rozměr listu, takže měřítko pak stačí potvrdit.
        </p>

        {withImage.length === 0 ? (
          <button type="button" onClick={() => setImportOpen(true)} className="mt-4 w-full rounded-2xl border-2 border-dashed border-white/[0.15] hover:border-blue-400/60 hover:bg-blue-500/5 transition p-10 text-center">
            <FileUp className="w-8 h-8 text-blue-300 mx-auto" />
            <span className="block mt-3 text-base font-extrabold text-white">Nahrát půdorys</span>
            <span className="block mt-1 text-sm text-slate-400">PDF, JPG nebo PNG. Vícestránkové PDF se rozdělí na patra.</span>
          </button>
        ) : (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {floors.map((floor) => (
              <div key={floor.id} className={card}>
                <div className="aspect-[4/3] rounded-xl bg-white overflow-hidden flex items-center justify-center">
                  {floor.floorplanImg
                    ? <img src={floor.floorplanImg} alt={`Půdorys ${floor.name}`} className="max-w-full max-h-full object-contain" />
                    : <span className="text-xs text-slate-500 px-3 text-center">Bez podkladu. Další nahraný půdorys doplní toto patro.</span>}
                </div>
                <label className="block mt-3">
                  <span className="sr-only">Název patra</span>
                  <input
                    className={input}
                    defaultValue={floor.name}
                    key={floor.name}
                    onBlur={(e) => { const name = e.target.value.trim(); if (name && name !== floor.name) onRename(floor.id, name); }}
                    aria-label="Název patra"
                  />
                </label>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-500 truncate" title={floor.sourceName}>
                    {floor.sourceName ?? (floor.floorplanImg ? 'Nahraný půdorys' : 'Bez souboru')}{floor.sourcePage ? `, strana ${floor.sourcePage}` : ''}
                  </span>
                  {floors.length > 1 && (
                    <button type="button" onClick={() => onRemove(floor)} className="p-1.5 rounded-lg text-slate-400 hover:text-red-300 hover:bg-red-500/10 transition" title="Smazat patro" aria-label={`Smazat patro ${floor.name}`}>
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
            <button type="button" onClick={() => setImportOpen(true)} className="rounded-2xl border-2 border-dashed border-white/[0.12] hover:border-blue-400/60 hover:bg-blue-500/5 transition p-6 text-center min-h-[160px]">
              <FileUp className="w-6 h-6 text-blue-300 mx-auto" />
              <span className="block mt-2 text-sm font-extrabold text-white">Přidat další půdorys</span>
            </button>
          </div>
        )}
      </section>

      <section>
        <h2 className="text-lg font-extrabold text-white">Co ve výkresu už je</h2>
        <p className="text-sm text-slate-400 mt-1">Podle toho průvodce pozná, jestli má značky navrhnout sám.</p>
        <div className="mt-3 grid gap-3 md:grid-cols-3" role="radiogroup" aria-label="Co ve výkresu už je">
          {UNDERLAY_MODES.map((mode) => (
            <button key={mode.id} type="button" role="radio" aria-checked={underlay === mode.id} onClick={() => onUnderlay(mode.id)} className={choiceClass(underlay === mode.id)}>
              <span className="block text-sm font-extrabold">{mode.name}</span>
              <span className="block text-xs text-slate-400 mt-1 leading-relaxed">{mode.hint}</span>
            </button>
          ))}
        </div>
      </section>

      <FloorImportDialog
        open={importOpen}
        existingFloorCount={floors.length}
        firstPageName={floors.find((f) => !f.floorplanImg)?.name}
        onClose={() => setImportOpen(false)}
        onImport={onImport}
      />
    </div>
  );
}

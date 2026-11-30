import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileJson, Loader2, Upload } from 'lucide-react';
import Modal from '../ui/Modal';
import { suggestUser } from '../../lib/flowiiImport/parse';
import { runTrelloImport, type TrelloImportResult } from '../../lib/boards/trelloImport';
import { parseTrelloExport, type ParsedTrello } from '../../lib/boards/trelloParse';
import type { Member } from '../../lib/boards/types';
import { btnGhost, btnPrimary, inputCls } from './ui';

interface Props {
  open: boolean;
  orgId: string;
  userId: string;
  members: Member[];
  onClose: () => void;
  onImported: (boardId: string) => void;
}

interface LogLine { level: 'info' | 'warn' | 'error'; text: string }

/** Import nástěnky z Trella (export JSON). Opakovaný import stejného souboru data aktualizuje. */
export default function TrelloImportModal({ open, orgId, userId, members, onClose, onImported }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [parsed, setParsed] = useState<ParsedTrello | null>(null);
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState('');
  const [memberMap, setMemberMap] = useState<Record<string, string | null>>({});
  const [includeArchived, setIncludeArchived] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ step: string; done: number; total: number } | null>(null);
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [result, setResult] = useState<TrelloImportResult | null>(null);

  const stats = useMemo(() => {
    if (!parsed) return null;
    const lists = parsed.lists.filter(l => includeArchived || !l.archived);
    const refs = new Set(lists.map(l => l.ref));
    const cards = parsed.cards.filter(c => refs.has(c.listRef) && (includeArchived || !c.archived));
    return { lists: lists.length, cards: cards.length, archivedCards: parsed.cards.filter(c => c.archived).length };
  }, [parsed, includeArchived]);

  const reset = () => { setParsed(null); setFileName(''); setError(''); setLogs([]); setResult(null); setProgress(null); };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    reset();
    setFileName(file.name);
    try {
      const p = parseTrelloExport(JSON.parse(await file.text()));
      setParsed(p);
      const map: Record<string, string | null> = {};
      for (const m of p.members) map[m.ref] = suggestUser(m.name, members);
      setMemberMap(map);
    } catch (e) {
      setError(e instanceof SyntaxError ? 'Soubor není platný JSON.' : (e as Error).message);
    }
  };

  const run = async () => {
    if (!parsed) return;
    setRunning(true);
    setLogs([]);
    try {
      const res = await runTrelloImport(parsed, {
        orgId, userId, memberMap, includeArchived,
        onProgress: (step, done, total) => setProgress({ step, done, total }),
        onLog: (level, text) => setLogs(prev => [...prev, { level, text }]),
      });
      setResult(res);
    } catch (e) {
      setLogs(prev => [...prev, { level: 'error', text: (e as Error).message }]);
    }
    setRunning(false);
  };

  const close = () => { if (running) return; reset(); onClose(); };

  return (
    <Modal open={open} onClose={close} title="Import nástěnky z Trella" size="lg">
      {!parsed && !result && (
        <div className="space-y-4">
          <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 text-xs leading-relaxed text-slate-400">
            <p className="mb-1 font-semibold text-slate-200">Jak získat soubor z Trella</p>
            <ol className="list-decimal space-y-0.5 pl-4">
              <li>Otevři nástěnku v Trellu a vpravo nahoře klikni na <span className="font-semibold text-slate-200">⋯ (Menu)</span>.</li>
              <li>Zvol <span className="font-semibold text-slate-200">Tisk, export a sdílení → Exportovat jako JSON</span>.</li>
              <li>Uložený soubor nahraj sem. Každá nástěnka se importuje zvlášť.</li>
            </ol>
          </div>
          <button onClick={() => fileRef.current?.click()} className="flex w-full flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-white/15 p-8 text-slate-300 transition hover:border-blue-400/50 hover:bg-white/[0.03]">
            <Upload className="h-7 w-7 text-slate-500" />
            <span className="text-sm font-semibold">Vybrat soubor .json</span>
          </button>
          <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={e => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
          {error && <p className="flex items-start gap-2 rounded-lg bg-red-400/10 px-3 py-2 text-xs text-red-300"><AlertTriangle className="h-4 w-4 shrink-0" /> {fileName}: {error}</p>}
        </div>
      )}

      {parsed && !result && stats && (
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
            <FileJson className="mt-0.5 h-5 w-5 shrink-0 text-blue-300" />
            <div className="min-w-0">
              <div className="truncate text-sm font-extrabold text-white">{parsed.board.name}</div>
              <div className="text-xs text-slate-400">
                {stats.lists} sloupců · {stats.cards} karet · {parsed.labels.length} štítků · {parsed.checklists.length} checklistů · {parsed.comments.length} komentářů · {parsed.attachments.length} příloh
              </div>
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-200">
            <input type="checkbox" checked={includeArchived} onChange={e => setIncludeArchived(e.target.checked)} className="h-4 w-4" />
            Importovat i archivované karty a sloupce ({stats.archivedCards} karet)
          </label>

          {parsed.members.length > 0 && (
            <div>
              <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">Členové z Trella → uživatelé</div>
              <div className="space-y-1.5">
                {parsed.members.map(m => (
                  <div key={m.ref} className="grid grid-cols-[1fr_1fr] items-center gap-2">
                    <span className="truncate text-sm text-slate-300" title={m.username}>{m.name}</span>
                    <select value={memberMap[m.ref] || ''} onChange={e => setMemberMap(v => ({ ...v, [m.ref]: e.target.value || null }))} className={inputCls}>
                      <option value="" className="bg-navy-800">— nepřiřazovat —</option>
                      {members.map(u => <option key={u.id} value={u.id} className="bg-navy-800">{u.name}</option>)}
                    </select>
                  </div>
                ))}
              </div>
              <p className="mt-1.5 text-[11px] text-slate-500">Nenamapovaní členové se na kartách neobjeví; jejich komentáře zůstanou podepsané jménem z Trella.</p>
            </div>
          )}

          {running && progress && (
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-white"><Loader2 className="h-4 w-4 animate-spin text-blue-400" /> {progress.step}</div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full bg-[#3b82f6] transition-all" style={{ width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%` }} /></div>
            </div>
          )}
          <Logs logs={logs} />

          <div className="flex justify-between">
            <button onClick={reset} disabled={running} className={btnGhost}>Jiný soubor</button>
            <button onClick={run} disabled={running} className={btnPrimary}>{running && <Loader2 className="h-4 w-4 animate-spin" />} Importovat</button>
          </div>
        </div>
      )}

      {result && (
        <div className="space-y-4">
          <div className="flex items-center gap-2 text-sm font-extrabold text-emerald-400"><CheckCircle2 className="h-5 w-5" /> Import dokončen</div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {Object.entries(result.counts).map(([k, v]) => (
              <div key={k} className="rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-2">
                <div className="text-[11px] text-slate-500">{k}</div>
                <div className="text-lg font-extrabold tabular-nums text-white">{v}</div>
              </div>
            ))}
          </div>
          <Logs logs={logs} />
          <div className="flex justify-between">
            <button onClick={reset} className={btnGhost}>Importovat další nástěnku</button>
            <button onClick={() => { const id = result.boardId; reset(); onImported(id); }} className={btnPrimary}>Otevřít nástěnku</button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function Logs({ logs }: { logs: LogLine[] }) {
  if (logs.length === 0) return null;
  return (
    <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-white/[0.08] bg-black/20 p-2 text-[11px] leading-relaxed">
      {logs.map((l, i) => (
        <div key={i} className={l.level === 'error' ? 'text-red-300' : l.level === 'warn' ? 'text-amber-300' : 'text-slate-400'}>
          {l.level === 'error' ? '✖ ' : l.level === 'warn' ? '⚠ ' : '• '}{l.text}
        </div>
      ))}
    </div>
  );
}

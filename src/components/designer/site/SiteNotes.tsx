import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, Check, Loader2, MessageSquare, Trash2, X } from 'lucide-react';
import { siteNotePhotoUrl, uploadSiteNotePhoto, type SiteNote } from '../../../lib/siteDesign/siteNotes';

/** Špendlíky poznámek ze stavby v plánu patra (uvnitř zvětšovaného plátna). */
export function SiteNotesLayer({ notes, activeId, onOpen }: {
  notes: SiteNote[];
  activeId: string | null;
  onOpen: (id: string) => void;
}) {
  return (
    <>
      {notes.map((note, i) => (
        <button
          key={note.id}
          type="button"
          onClick={(e) => { e.stopPropagation(); onOpen(note.id); }}
          onPointerDown={(e) => e.stopPropagation()}
          className={`absolute pointer-events-auto flex items-center justify-center rounded-full rounded-bl-none border-2 shadow-lg font-extrabold text-[11px] ${
            note.resolved ? 'bg-slate-400 border-white text-slate-800' : 'bg-amber-400 border-white text-slate-900'
          } ${activeId === note.id ? 'ring-4 ring-amber-300/60' : ''}`}
          style={{ left: `${note.x * 100}%`, top: `${note.y * 100}%`, width: 28, height: 28, transform: 'translate(0, -100%)', zIndex: 70, touchAction: 'manipulation' }}
          title={note.text || 'Poznámka ze stavby'}
          aria-label={`Poznámka ${i + 1}${note.text ? `: ${note.text}` : ''}`}
        >
          {note.photos.length > 0 ? <Camera className="w-3.5 h-3.5" /> : i + 1}
        </button>
      ))}
    </>
  );
}

function PhotoThumb({ path }: { path: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let alive = true;
    siteNotePhotoUrl(path).then((u) => { if (alive) setUrl(u); }).catch(() => undefined);
    return () => { alive = false; };
  }, [path]);
  return url ? (
    <a href={url} target="_blank" rel="noopener noreferrer" className="block w-20 h-20 rounded-lg overflow-hidden border border-white/10 bg-white/[0.04]">
      <img src={url} alt="Fotka ze stavby" className="w-full h-full object-cover" />
    </a>
  ) : (
    <div className="w-20 h-20 rounded-lg border border-white/10 bg-white/[0.04] animate-pulse" />
  );
}

/**
 * Panel poznámky ze stavby (vysune se zespodu, na tabletu i telefonu):
 * text, fotky z fotoaparátu, vyřešeno, smazání.
 */
export function SiteNoteSheet({ note, projectId, onChange, onDelete, onClose }: {
  note: SiteNote | null;
  projectId: string;
  onChange: (note: SiteNote) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const noteId = note?.id;

  useEffect(() => {
    setText(note?.text ?? '');
    setError('');
    // Jen při otevření jiné poznámky; průběžné změny textu drží panel sám.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId]);

  if (!note) return null;

  const commitText = () => { if (text !== note.text) onChange({ ...note, text }); };

  const addPhotos = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true); setError('');
    try {
      const paths: string[] = [];
      for (const file of Array.from(files)) paths.push(await uploadSiteNotePhoto(projectId, note.id, file));
      onChange({ ...note, text, photos: [...note.photos, ...paths] });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fotku se nepodařilo nahrát.');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return createPortal(
    <div className="fixed inset-x-0 bottom-0 z-[95] flex justify-center pointer-events-none" role="dialog" aria-label="Poznámka ze stavby">
      <div className="pointer-events-auto w-full max-w-xl bg-navy-900 border border-white/10 rounded-t-2xl shadow-2xl p-4 space-y-3 animate-sheet-up" style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-extrabold text-white">
            <MessageSquare className="w-4 h-4 text-amber-300" /> Poznámka ze stavby
          </div>
          <div className="text-[11px] text-slate-500">
            {new Date(note.createdAt).toLocaleString('cs-CZ')}{note.createdBy ? ` · ${note.createdBy}` : ''}
          </div>
          <button type="button" onClick={() => { commitText(); onClose(); }} className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06]" aria-label="Zavřít">
            <X className="w-5 h-5" />
          </button>
        </div>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commitText}
          rows={3}
          autoFocus={!note.text}
          placeholder="Co je potřeba vědět: změna trasy, chybějící krabice, dohoda s klientem…"
          className="w-full px-3 py-2.5 rounded-xl border border-white/10 bg-white/[0.04] text-sm text-white focus:outline-none focus:ring-2 focus:ring-amber-400/30 resize-none"
        />
        <div className="flex flex-wrap gap-2">
          {note.photos.map((p) => <PhotoThumb key={p} path={p} />)}
          <input ref={fileRef} type="file" accept="image/*" capture="environment" multiple className="hidden" onChange={(e) => void addPhotos(e.target.files)} />
          <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading}
            className="w-20 h-20 rounded-lg border-2 border-dashed border-white/15 text-slate-400 hover:text-amber-300 hover:border-amber-300/50 flex flex-col items-center justify-center gap-1 text-[11px] font-bold disabled:opacity-50">
            {uploading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Camera className="w-5 h-5" />}
            Fotka
          </button>
        </div>
        {error && <p className="text-xs text-red-400" role="alert">{error}</p>}
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => onChange({ ...note, text, resolved: !note.resolved })}
            className={`flex items-center gap-1.5 min-h-[44px] px-3 rounded-xl text-sm font-bold transition ${note.resolved ? 'bg-emerald-600 text-white' : 'bg-white/[0.08] text-slate-200 hover:bg-white/[0.14]'}`}>
            <Check className="w-4 h-4" /> {note.resolved ? 'Vyřešeno' : 'Označit jako vyřešené'}
          </button>
          <div className="flex-1" />
          <button type="button" onClick={() => onDelete(note.id)}
            className="flex items-center gap-1.5 min-h-[44px] px-3 rounded-xl text-sm font-bold text-red-300 hover:bg-red-500/10 transition">
            <Trash2 className="w-4 h-4" /> Smazat
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

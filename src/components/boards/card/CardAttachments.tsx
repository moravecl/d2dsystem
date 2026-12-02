import { confirmDialog } from '../../../lib/dialogs';
import { timeAgo } from '../../../lib/boards/filters';
import { useRef, useState } from 'react';
import { ExternalLink, FileText, Image as ImageIcon, Link2, Loader2, Paperclip, Trash2, Upload } from 'lucide-react';
import * as api from '../../../lib/boards/api';
import type { CardDetail } from '../../../lib/boards/api';
import type { Attachment, Card } from '../../../lib/boards/types';
import { inputCls } from '../ui';

interface Props {
  card: Card;
  detail: CardDetail;
  setDetail: (fn: (d: CardDetail) => CardDetail) => void;
  userId: string;
  onError: (msg: string) => void;
  onSetCover: (url: string | null) => void;
  onLog: (action: string, data: Record<string, unknown>) => void;
}

const isImage = (a: Attachment) => a.kind === 'file' && (a.mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|avif)$/i.test(a.name));

function fmtSize(bytes: number): string {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} kB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default function CardAttachments({ card, detail, setDetail, userId, onError, onSetCover, onLog }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(0);
  const [linkOpen, setLinkOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');

  const upload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    setUploading(list.length);
    for (const f of list) {
      try {
        const a = await api.uploadAttachment(card.id, f, userId);
        setDetail(d => ({ ...d, attachments: [a, ...d.attachments] }));
        onLog('attachment_added', { name: a.name });
      } catch (e) {
        onError(`${f.name}: ${(e as Error).message}`);
      }
      setUploading(n => n - 1);
    }
    setUploading(0);
  };

  const addLink = async () => {
    let u = url.trim();
    if (!u) return;
    if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
    try {
      const a = await api.addLinkAttachment(card.id, u, name.trim(), userId);
      setDetail(d => ({ ...d, attachments: [a, ...d.attachments] }));
      onLog('attachment_added', { name: a.name });
      setUrl(''); setName(''); setLinkOpen(false);
    } catch (e) {
      onError((e as Error).message);
    }
  };

  const remove = async (a: Attachment) => {
    if (!(await confirmDialog(`Odebrat přílohu „${a.name}"?`))) return;
    setDetail(d => ({ ...d, attachments: d.attachments.filter(x => x.id !== a.id) }));
    if (card.cover_url === a.url) onSetCover(null);
    try {
      await api.deleteAttachment(a);
      onLog('attachment_removed', { name: a.name });
    } catch (e) {
      onError((e as Error).message);
    }
  };

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Paperclip className="h-4 w-4 text-slate-400" />
        <span className="text-sm font-bold text-white">Přílohy</span>
        <div className="ml-auto flex items-center gap-1.5">
          <input ref={fileRef} type="file" multiple className="hidden" onChange={e => { upload(e.target.files); e.target.value = ''; }} />
          <button onClick={() => fileRef.current?.click()} disabled={uploading > 0} className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.06] px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/[0.12] disabled:opacity-50">
            {uploading > 0 ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
            {uploading > 0 ? `Nahrávám (${uploading})…` : 'Nahrát soubor'}
          </button>
          <button onClick={() => setLinkOpen(v => !v)} className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.06] px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/[0.12]">
            <Link2 className="h-3.5 w-3.5" /> Odkaz
          </button>
        </div>
      </div>

      {linkOpen && (
        <div className="mb-3 space-y-2 rounded-lg border border-white/10 bg-navy-900/60 p-2.5">
          <input autoFocus value={url} onChange={e => setUrl(e.target.value)} placeholder="https://…" className={inputCls} onKeyDown={e => { if (e.key === 'Enter') addLink(); }} />
          <input value={name} onChange={e => setName(e.target.value)} placeholder="Název odkazu (volitelné)" className={inputCls} onKeyDown={e => { if (e.key === 'Enter') addLink(); }} />
          <button onClick={addLink} disabled={!url.trim()} className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50">Přidat odkaz</button>
        </div>
      )}

      {detail.attachments.length === 0 ? (
        <p className="pl-6 text-xs text-slate-500">Žádné přílohy.</p>
      ) : (
        <div className="space-y-1.5">
          {detail.attachments.map(a => (
            <div key={a.id} className="flex items-center gap-3 rounded-lg border border-white/[0.06] bg-white/[0.03] p-2">
              <a href={a.url} target="_blank" rel="noreferrer" className="flex h-12 w-16 shrink-0 items-center justify-center overflow-hidden rounded bg-navy-900 text-slate-400">
                {isImage(a) ? <img src={a.url} alt="" className="h-full w-full object-cover" loading="lazy" />
                  : a.kind === 'link' ? <Link2 className="h-5 w-5" /> : <FileText className="h-5 w-5" />}
              </a>
              <div className="min-w-0 flex-1">
                <a href={a.url} target="_blank" rel="noreferrer" className="block truncate text-sm font-semibold text-slate-100 hover:text-blue-300">{a.name}</a>
                <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
                  <span>{timeAgo(a.created_at)}</span>
                  {a.size_bytes > 0 && <span>{fmtSize(a.size_bytes)}</span>}
                  {a.kind === 'link' && <span className="inline-flex items-center gap-0.5"><ExternalLink className="h-3 w-3" /> odkaz</span>}
                  {isImage(a) && (
                    card.cover_url === a.url
                      ? <button onClick={() => onSetCover(null)} className="font-semibold text-amber-300 hover:underline">Odebrat obal</button>
                      : <button onClick={() => onSetCover(a.url)} className="inline-flex items-center gap-0.5 font-semibold text-slate-300 hover:text-white hover:underline"><ImageIcon className="h-3 w-3" /> Nastavit jako obal</button>
                  )}
                </div>
              </div>
              <button onClick={() => remove(a)} className="shrink-0 rounded p-1.5 text-slate-500 hover:bg-white/10 hover:text-red-400"><Trash2 className="h-3.5 w-3.5" /></button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

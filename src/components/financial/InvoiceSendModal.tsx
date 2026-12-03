import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, FileText, Loader2, Send } from 'lucide-react';
import Modal from '../ui/Modal';
import { useToast } from '../ui/Toast';
import {
  invoiceFileName,
  parseEmailList,
  textToEmailHtml,
  type InvoiceEmailDraft,
  type InvoiceEmailKind,
} from '../../lib/invoiceEmail';
import {
  checkAttachmentSupport,
  loadSenderAccounts,
  recordDispatch,
  sendInvoiceEmail,
  type SenderAccount,
} from '../../lib/invoiceSend';
import { blobToBase64 } from './pdf/generateInvoicePdf';

interface Props {
  open: boolean;
  kind: InvoiceEmailKind;
  /** Poradi upominky (u faktury 0). */
  reminderLevel: number;
  invoiceId: string;
  invoiceNumber: string;
  documentLabel: string;
  projectId: string | null;
  /** E-mail klienta z jeho karty; prazdne = uzivatel ho doplni. */
  defaultTo: string;
  draft: InvoiceEmailDraft;
  /** Doklad je koncept: odeslanim se vystavi. */
  isDraft: boolean;
  buildPdf: () => Promise<Blob>;
  onClose: () => void;
  /** E-mail odesel (a je zapsany v historii, pokud se zapis povedl). */
  onSent: () => void;
}

type Readiness = 'checking' | 'ready' | 'no-account' | 'no-attachments';

const inputClass = 'w-full bg-white/[0.06] border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500/50';

export default function InvoiceSendModal(props: Props) {
  const { open, kind, reminderLevel, invoiceId, invoiceNumber, documentLabel, projectId, defaultTo, draft, isDraft, buildPdf, onClose, onSent } = props;
  const { toast } = useToast();
  const [readiness, setReadiness] = useState<Readiness>('checking');
  const [accounts, setAccounts] = useState<SenderAccount[]>([]);
  const [accountId, setAccountId] = useState('');
  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState('');
  const pdfRef = useRef<Blob | null>(null);

  // Pri kazdem otevreni se formular predvyplni znovu (jiny doklad, jina upominka).
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setTo(defaultTo);
    setCc('');
    setSubject(draft.subject);
    setText(draft.text);
    setError('');
    setReadiness('checking');
    pdfRef.current = null;
    (async () => {
      const [list, attachments] = await Promise.all([loadSenderAccounts(), checkAttachmentSupport()]);
      if (cancelled) return;
      setAccounts(list);
      setAccountId(list[0]?.id ?? '');
      setReadiness(list.length === 0 ? 'no-account' : attachments ? 'ready' : 'no-attachments');
    })();
    return () => { cancelled = true; };
    // draft a defaultTo se ctou jen pri otevreni; pri psani se nemaji prepisovat
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, invoiceId, kind, reminderLevel]);

  const fileName = invoiceFileName(documentLabel, invoiceNumber);

  const getPdf = async (): Promise<Blob> => {
    if (!pdfRef.current) pdfRef.current = await buildPdf();
    return pdfRef.current;
  };

  const showPdf = async () => {
    // Okno se otevira hned pri kliknuti, jinak by ho prohlizec zablokoval.
    const preview = window.open('', '_blank');
    setPreviewing(true);
    try {
      const blob = await getPdf();
      const url = URL.createObjectURL(blob);
      if (preview) preview.location.href = url;
      else toast('Náhled se nepodařilo otevřít. Povolte pro tento web vyskakovací okna.', 'error');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      preview?.close();
      toast('PDF se nepodařilo vytvořit', 'error');
    }
    setPreviewing(false);
  };

  const handleSend = async () => {
    setError('');
    const recipients = parseEmailList(to);
    const copies = parseEmailList(cc);
    if (recipients.invalid.length > 0 || copies.invalid.length > 0) {
      setError(`Neplatná e-mailová adresa: ${[...recipients.invalid, ...copies.invalid].join(', ')}`);
      return;
    }
    if (recipients.valid.length === 0) { setError('Doplňte e-mail příjemce.'); return; }
    if (!subject.trim()) { setError('Doplňte předmět zprávy.'); return; }
    if (!text.trim()) { setError('Doplňte text zprávy.'); return; }
    if (!accountId) { setError('Vyberte účet, ze kterého se má e-mail odeslat.'); return; }

    setSending(true);
    let base64: string;
    try {
      base64 = await blobToBase64(await getPdf());
    } catch {
      setSending(false);
      setError('PDF dokladu se nepodařilo vytvořit.');
      return;
    }
    const problem = await sendInvoiceEmail({
      smtpAccountId: accountId,
      to: recipients.valid,
      cc: copies.valid,
      subject: subject.trim(),
      html: textToEmailHtml(text),
      text,
      projectId,
      attachment: { filename: fileName, base64 },
    });
    if (problem) {
      setSending(false);
      setError(problem);
      return;
    }
    const recorded = await recordDispatch({
      invoiceId,
      kind,
      reminderLevel,
      to: recipients.valid,
      subject: subject.trim(),
    });
    setSending(false);
    toast(
      recorded
        ? `${kind === 'reminder' ? 'Upomínka odeslána' : 'Doklad odeslán'} na ${recipients.valid.join(', ')}`
        : 'E-mail odešel, ale nepodařilo se ho zapsat do historie dokladu',
      recorded ? 'success' : 'info',
    );
    onSent();
  };

  const title = kind === 'reminder'
    ? `${reminderLevel <= 1 ? 'Upomínka' : `${reminderLevel}. upomínka`} k dokladu ${invoiceNumber}`
    : `Odeslat ${invoiceNumber} e-mailem`;

  return (
    <Modal
      open={open}
      onClose={() => { if (!sending) onClose(); }}
      title={title}
      size="lg"
      footer={
        <>
          <button onClick={onClose} disabled={sending} className="px-4 py-2 text-sm font-medium text-slate-300 hover:bg-white/[0.06] rounded-lg transition disabled:opacity-50">Zrušit</button>
          <button
            onClick={handleSend}
            disabled={sending || readiness !== 'ready'}
            className="flex items-center gap-2 px-5 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition disabled:opacity-50"
          >
            {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            {sending ? 'Odesílám…' : 'Odeslat'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {readiness === 'checking' && (
          <p className="flex items-center gap-2 text-sm text-slate-400"><Loader2 className="w-4 h-4 animate-spin" /> Připravuji odeslání…</p>
        )}
        {readiness === 'no-account' && (
          <div className="flex items-start gap-2.5 bg-amber-500/10 border border-amber-500/25 rounded-xl p-3 text-sm text-amber-200">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Firma zatím nemá nastavený účet pro odesílání e-mailů. Správce ho přidá v{' '}
              <Link to="/admin/smtp" className="underline hover:text-white">Administraci → E-mailové účty</Link>.
            </span>
          </div>
        )}
        {readiness === 'no-attachments' && (
          <div className="flex items-start gap-2.5 bg-amber-500/10 border border-amber-500/25 rounded-xl p-3 text-sm text-amber-200">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>Odesílání příloh zatím není na serveru zapnuté (funkce pro odesílání e-mailů není aktualizovaná). Doklad proto teď e-mailem odeslat nejde.</span>
          </div>
        )}

        {accounts.length > 1 && (
          <div>
            <label htmlFor="invoice-send-account" className="block text-xs font-medium text-slate-400 mb-1">Odeslat z účtu</label>
            <select id="invoice-send-account" value={accountId} onChange={(e) => setAccountId(e.target.value)} className={inputClass}>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.from_email})</option>)}
            </select>
          </div>
        )}
        {accounts.length === 1 && (
          <p className="text-xs text-slate-500">Odesílá se z účtu {accounts[0].from_email}.</p>
        )}

        <div>
          <label htmlFor="invoice-send-to" className="block text-xs font-medium text-slate-400 mb-1">Komu</label>
          <input id="invoice-send-to" type="text" inputMode="email" autoComplete="off" value={to} onChange={(e) => setTo(e.target.value)}
            placeholder="e-mail klienta, více adres oddělte čárkou" className={inputClass} />
          {!defaultTo && <p className="text-[11px] text-slate-500 mt-1">Klient nemá v kartě vyplněný e-mail, doplňte ho ručně.</p>}
        </div>
        <div>
          <label htmlFor="invoice-send-cc" className="block text-xs font-medium text-slate-400 mb-1">Kopie (nepovinné)</label>
          <input id="invoice-send-cc" type="text" inputMode="email" autoComplete="off" value={cc} onChange={(e) => setCc(e.target.value)} className={inputClass} />
        </div>
        <div>
          <label htmlFor="invoice-send-subject" className="block text-xs font-medium text-slate-400 mb-1">Předmět</label>
          <input id="invoice-send-subject" type="text" value={subject} onChange={(e) => setSubject(e.target.value)} className={inputClass} />
        </div>
        <div>
          <label htmlFor="invoice-send-text" className="block text-xs font-medium text-slate-400 mb-1">Text zprávy</label>
          <textarea id="invoice-send-text" rows={10} value={text} onChange={(e) => setText(e.target.value)} className={`${inputClass} leading-relaxed resize-y`} />
        </div>

        <div className="flex items-center justify-between gap-3 bg-white/[0.04] border border-white/[0.08] rounded-xl px-3 py-2.5">
          <span className="flex items-center gap-2 min-w-0 text-sm text-slate-300">
            <FileText className="w-4 h-4 text-slate-400 shrink-0" />
            <span className="truncate">Příloha: {fileName}</span>
          </span>
          <button onClick={showPdf} disabled={previewing} className="shrink-0 text-xs font-medium text-blue-300 hover:text-blue-200 disabled:opacity-50">
            {previewing ? 'Vytvářím…' : 'Zobrazit PDF'}
          </button>
        </div>

        {isDraft && kind === 'invoice' && (
          <p className="text-xs text-slate-400">Doklad je zatím koncept. Odesláním se vystaví a už ho nepůjde upravit.</p>
        )}
        {error && (
          <p role="alert" className="flex items-start gap-2 text-sm text-red-300"><AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />{error}</p>
        )}
      </div>
    </Modal>
  );
}

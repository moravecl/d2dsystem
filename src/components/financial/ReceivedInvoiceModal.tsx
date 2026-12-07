import { confirmDialog } from '../../lib/dialogs';
import { useState, useEffect, useCallback, useRef } from 'react';
import { Plus, Trash2, Package, ChevronDown, ChevronUp, Paperclip, Upload, FileText, Image as ImageIcon, X, ExternalLink, CheckCircle, Sparkles, Landmark } from 'lucide-react';
import Modal from '../ui/Modal';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useOrganization } from '../../contexts/OrganizationContext';
import { useToast } from '../ui/Toast';
import InvoiceExtractPanel from './received/InvoiceExtractPanel';
import { EMPTY_EXTRACT, type ExtractPanelState } from './received/extractPanelState';
import PaymentQrCode from './received/PaymentQrCode';
import { checkExtractedInvoice, extractInvoice, InvoiceExtractError, isInvoiceFile } from '../../lib/receivedInvoices/invoiceExtract';
import { applyExtraction, dueDaysBetween, type SupplierOption } from '../../lib/receivedInvoices/applyExtraction';
import {
  attachmentUrl, deleteAttachment as removeAttachment, downloadAttachment, uploadInvoiceFile, type InvoiceAttachment,
} from '../../lib/receivedInvoices/invoiceFiles';
import { resolvePayeeAccount } from '../../lib/payments/czAccount';

interface ProjectRef { id: string; project_name: string; }
interface WarehouseItemRef { id: string; name: string; unit: string; quantity: number; }

interface InvoiceItemForm {
  id?: string;
  description: string;
  quantity: number;
  unit: string;
  unit_price: number;
  total_price: number;
  vat_rate: number;
  project_id: string;
  warehouse_item_id: string;
  create_receipt: boolean;
  /** Příjemka k položce už byla při dřívějším uložení vytvořena (jen v UI, neukládá se). */
  receipt_done?: boolean;
  note: string;
}

export interface ReceivedInvoice {
  id: string;
  supplier_name: string;
  supplier_id: string | null;
  invoice_number: string;
  invoice_date: string;
  due_date: string;
  paid_date?: string;
  paid_amount?: number;
  total_amount: number;
  tax_amount: number;
  status: string;
  project_id: string | null;
  note: string;
  created_by: string;
  created_at: string;
  updated_at: string;
  // S42: platební údaje (do nasazení migrace můžou chybět)
  variable_symbol?: string;
  constant_symbol?: string;
  specific_symbol?: string;
  bank_account?: string;
  iban?: string;
  swift?: string;
  currency?: string;
  taxable_date?: string | null;
  supplier_ico?: string;
  supplier_dic?: string;
  payment_method?: string;
  payment_exported_at?: string | null;
  extracted_at?: string | null;
}

interface Props {
  open: boolean;
  onClose: () => void;
  invoice: ReceivedInvoice | null;
  onSaved: () => void;
}

const EMPTY_ITEM: InvoiceItemForm = {
  description: '', quantity: 1, unit: 'ks', unit_price: 0,
  total_price: 0, vat_rate: 21, project_id: '', warehouse_item_id: '',
  create_receipt: false, note: '',
};

const BASE_VAT_RATES = [0, 12, 21];

const PAYMENT_METHODS = [
  { value: 'bank_transfer', label: 'Převodem' },
  { value: 'cash', label: 'Hotově' },
  { value: 'card', label: 'Kartou' },
  { value: 'cash_on_delivery', label: 'Dobírka' },
  { value: 'already_paid', label: 'Uhrazeno předem' },
  { value: 'other', label: 'Jinak' },
];

const CURRENCIES = ['CZK', 'EUR', 'USD'];

function addDays(dateStr: string, days: number): string {
  const d = new Date(dateStr);
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
}

const todayIso = () => new Date().toISOString().split('T')[0];

interface InvoiceForm {
  supplier_id: string; supplier_name: string; supplier_ico: string; supplier_dic: string;
  invoice_number: string; invoice_date: string; taxable_date: string; due_date: string;
  total_amount: number; tax_amount: number; currency: string;
  status: string; project_id: string; job_subcontractor_id: string; note: string;
  payment_method: string;
  variable_symbol: string; constant_symbol: string; specific_symbol: string;
  bank_account: string; iban: string; swift: string;
}

function emptyForm(): InvoiceForm {
  const today = todayIso();
  return {
    supplier_id: '', supplier_name: '', supplier_ico: '', supplier_dic: '',
    invoice_number: '', invoice_date: today, taxable_date: '', due_date: addDays(today, 14),
    total_amount: 0, tax_amount: 0, currency: 'CZK',
    status: 'draft', project_id: '', job_subcontractor_id: '', note: '',
    payment_method: 'bank_transfer',
    variable_symbol: '', constant_symbol: '', specific_symbol: '',
    bank_account: '', iban: '', swift: '',
  };
}

const inputCls = 'w-full px-3 py-2.5 rounded-xl border border-white/10 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20';
const labelCls = 'block text-xs font-semibold text-slate-400 mb-1.5';

export default function ReceivedInvoiceModal({ open, onClose, invoice, onSaved }: Props) {
  const { user, profile: authProfile } = useAuth();
  const { organization } = useOrganization();
  const { toast } = useToast();
  const [projects, setProjects] = useState<ProjectRef[]>([]);
  const [warehouseItems, setWarehouseItems] = useState<WarehouseItemRef[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [ourIco, setOurIco] = useState('');
  const [saving, setSaving] = useState(false);
  const [itemsExpanded, setItemsExpanded] = useState(true);
  const [attachmentsExpanded, setAttachmentsExpanded] = useState(true);
  const [attachments, setAttachments] = useState<InvoiceAttachment[]>([]);
  const [uploadingFile, setUploadingFile] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [extract, setExtract] = useState<ExtractPanelState>(EMPTY_EXTRACT);
  const [newSupplier, setNewSupplier] = useState<{ offer: boolean; create: boolean; address: string }>({ offer: false, create: false, address: '' });
  const [saveAccount, setSaveAccount] = useState<{ offer: boolean; save: boolean }>({ offer: false, save: false });
  /** Číslo běhu vytěžení: výsledek staršího běhu se zahodí. */
  const extractRun = useRef(0);

  const [form, setForm] = useState<InvoiceForm>(emptyForm);
  const [items, setItems] = useState<InvoiceItemForm[]>([]);
  const [subOptions, setSubOptions] = useState<{ id: string; label: string; project_id: string }[]>([]);

  const loadRefs = useCallback(async () => {
    const { data: jsData } = await supabase.from('job_subcontractors')
      .select('id, subcontractors(name), jobs(project_id, projects(project_name))')
      .order('created_at', { ascending: false });
    setSubOptions(((jsData || []) as { id: string; subcontractors?: { name?: string }; jobs?: { project_id?: string; projects?: { project_name?: string } } }[]).map(r => ({
      id: r.id,
      label: `${r.subcontractors?.name || '—'} · ${r.jobs?.projects?.project_name || ''}`,
      project_id: r.jobs?.project_id || '',
    })));
    const [projRes, whRes, supRes, compRes] = await Promise.all([
      supabase.from('projects').select('id, project_name').neq('status', 'cancelled'),
      supabase.from('warehouse_items').select('id, name, unit, quantity').eq('is_active', true).order('name'),
      supabase.from('suppliers').select('*').eq('is_active', true).order('name'),
      supabase.from('company_info').select('company_id').limit(1).maybeSingle(),
    ]);
    setProjects((projRes.data || []) as ProjectRef[]);
    setWarehouseItems((whRes.data || []) as WarehouseItemRef[]);
    setSuppliers(((supRes.data || []) as Record<string, unknown>[]).map((s) => ({
      id: String(s.id),
      name: String(s.name ?? ''),
      ico: String(s.ico ?? ''),
      dic: String(s.dic ?? ''),
      default_due_days: Number(s.default_due_days ?? 14),
      bank_account: String(s.bank_account ?? ''),
      iban: String(s.iban ?? ''),
      swift: String(s.swift ?? ''),
    })));
    setOurIco(String((compRes.data as { company_id?: string } | null)?.company_id ?? ''));
  }, []);

  const loadAttachments = useCallback(async (invoiceId: string) => {
    const { data } = await supabase
      .from('received_invoice_attachments')
      .select('*')
      .eq('received_invoice_id', invoiceId)
      .order('created_at');
    if (data) setAttachments(data as InvoiceAttachment[]);
  }, []);

  const loadItems = useCallback(async (invoiceId: string) => {
    const { data } = await supabase
      .from('received_invoice_items')
      .select('*')
      .eq('received_invoice_id', invoiceId)
      .order('created_at');
    if (data) {
      setItems(data.map((d: Record<string, unknown>) => ({
        id: d.id as string,
        description: (d.description as string) || '',
        quantity: (d.quantity as number) || 1,
        unit: (d.unit as string) || 'ks',
        unit_price: (d.unit_price as number) || 0,
        total_price: (d.total_price as number) || 0,
        vat_rate: (d.vat_rate as number) ?? 21,
        project_id: (d.project_id as string) || '',
        warehouse_item_id: (d.warehouse_item_id as string) || '',
        create_receipt: (d.create_receipt as boolean) || false,
        // Uložený příznak znamená, že zboží už bylo naskladněno – znovu se nenaskladňuje.
        receipt_done: Boolean(d.create_receipt) && Boolean(d.warehouse_item_id),
        note: (d.note as string) || '',
      })));
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    loadRefs();
    extractRun.current += 1;
    setExtract(EMPTY_EXTRACT);
    setNewSupplier({ offer: false, create: false, address: '' });
    setSaveAccount({ offer: false, save: false });
    if (invoice) {
      setForm({
        supplier_id: invoice.supplier_id || '',
        supplier_name: invoice.supplier_name,
        supplier_ico: invoice.supplier_ico || '',
        supplier_dic: invoice.supplier_dic || '',
        invoice_number: invoice.invoice_number,
        invoice_date: invoice.invoice_date,
        taxable_date: invoice.taxable_date || '',
        due_date: invoice.due_date,
        total_amount: invoice.total_amount,
        tax_amount: invoice.tax_amount,
        currency: invoice.currency || 'CZK',
        status: invoice.status,
        project_id: invoice.project_id || '',
        job_subcontractor_id: (invoice as unknown as { job_subcontractor_id?: string }).job_subcontractor_id || '',
        note: invoice.note,
        payment_method: invoice.payment_method || 'bank_transfer',
        variable_symbol: invoice.variable_symbol || '',
        constant_symbol: invoice.constant_symbol || '',
        specific_symbol: invoice.specific_symbol || '',
        bank_account: invoice.bank_account || '',
        iban: invoice.iban || '',
        swift: invoice.swift || '',
      });
      loadItems(invoice.id);
      loadAttachments(invoice.id);
    } else {
      setForm(emptyForm());
      setItems([]);
      setAttachments([]);
    }
  }, [open, invoice, loadRefs, loadItems, loadAttachments]);

  const set = <K extends keyof InvoiceForm>(key: K, value: InvoiceForm[K]) => setForm(prev => ({ ...prev, [key]: value }));

  const handleSupplierChange = (supplierId: string) => {
    const sup = suppliers.find(s => s.id === supplierId);
    if (sup) {
      const invoiceDate = form.invoice_date || todayIso();
      const hasAccount = !!(form.bank_account || form.iban);
      setForm(prev => ({
        ...prev,
        supplier_id: sup.id,
        supplier_name: sup.name,
        supplier_ico: prev.supplier_ico || sup.ico,
        supplier_dic: prev.supplier_dic || sup.dic,
        due_date: addDays(invoiceDate, sup.default_due_days),
        // Účet z číselníku dodavatele, když ho faktura ještě nemá.
        ...(hasAccount ? {} : { bank_account: sup.bank_account, iban: sup.iban, swift: sup.swift }),
      }));
      setNewSupplier(prev => ({ ...prev, offer: false, create: false }));
    } else {
      setForm(prev => ({ ...prev, supplier_id: '', supplier_name: '' }));
    }
  };

  const handleInvoiceDateChange = (date: string) => {
    const sup = suppliers.find(s => s.id === form.supplier_id);
    setForm(prev => ({
      ...prev,
      invoice_date: date,
      ...(sup ? { due_date: addDays(date, sup.default_due_days) } : {}),
    }));
  };

  // -- Vytěžení -------------------------------------------------------------

  const runExtraction = async (file: File) => {
    if (!isInvoiceFile(file)) {
      setExtract({ ...EMPTY_EXTRACT, file, error: 'Vytěžit jde PDF nebo fotka (JPG, PNG).' });
      return;
    }
    const hasData = !!(form.invoice_number || form.total_amount || items.length);
    if (invoice && hasData && !(await confirmDialog('Přepsat údaje faktury tím, co AI přečte z originálu? Položky se nahradí (naskladněné zůstanou).'))) {
      return;
    }
    const run = ++extractRun.current;
    setExtract({ ...EMPTY_EXTRACT, file, busy: true });
    try {
      const { invoice: ex, costUsd } = await extractInvoice(file, (progress) => {
        if (run === extractRun.current) setExtract(prev => ({ ...prev, progress }));
      });
      if (run !== extractRun.current) return;
      const applied = applyExtraction(ex, suppliers, todayIso());
      setForm(prev => ({ ...prev, ...applied.form }));
      // Naskladněné položky zůstanou, ostatní nahradí položky z faktury.
      setItems(prev => [
        ...prev.filter(it => it.receipt_done),
        ...applied.items.map(it => ({ ...EMPTY_ITEM, ...it })),
      ]);
      setNewSupplier({ offer: applied.offerNewSupplier, create: applied.offerNewSupplier, address: applied.supplierAddress });
      setSaveAccount({ offer: applied.offerSaveAccount, save: applied.offerSaveAccount });
      setExtract({ ...EMPTY_EXTRACT, file, done: true, costUsd, checks: checkExtractedInvoice(ex, ourIco) });
    } catch (err) {
      if (run !== extractRun.current) return;
      const message = err instanceof InvoiceExtractError ? err.message : 'Fakturu se nepodařilo vytěžit. Zkuste to znovu.';
      setExtract({ ...EMPTY_EXTRACT, file, error: message });
    }
  };

  const extractFromAttachment = async (att: InvoiceAttachment) => {
    try {
      const blob = await downloadAttachment(att);
      const file = new File([blob], att.file_name, { type: att.mime_type || blob.type });
      await runExtraction(file);
    } catch {
      toast('Originál se nepodařilo načíst', 'error');
    }
  };

  const clearExtraction = () => {
    extractRun.current += 1;
    setExtract(EMPTY_EXTRACT);
  };

  // -- Položky ----------------------------------------------------------------

  const addItem = () => setItems(prev => [...prev, { ...EMPTY_ITEM }]);

  const updateItem = (idx: number, patch: Partial<InvoiceItemForm>) => {
    setItems(prev => prev.map((it, i) => {
      if (i !== idx) return it;
      const updated = { ...it, ...patch };
      if ('quantity' in patch || 'unit_price' in patch) {
        updated.total_price = updated.quantity * updated.unit_price;
      }
      return updated;
    }));
  };

  const removeItem = (idx: number) => setItems(prev => prev.filter((_, i) => i !== idx));

  const recalcTotals = () => {
    const base = items.reduce((s, it) => s + it.total_price, 0);
    const tax = items.reduce((s, it) => s + (it.total_price * it.vat_rate / 100), 0);
    setForm(prev => ({ ...prev, total_amount: Math.round((base + tax) * 100) / 100, tax_amount: Math.round(tax * 100) / 100 }));
  };

  // -- Přílohy ----------------------------------------------------------------

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !invoice || !organization) return;
    setUploadingFile(true);
    try {
      await uploadInvoiceFile({ orgId: organization.id, invoiceId: invoice.id, file, userId: user?.id });
      toast('Soubor nahrán');
      await loadAttachments(invoice.id);
    } catch {
      toast('Chyba při nahrávání', 'error');
    } finally {
      setUploadingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const openAttachment = async (att: InvoiceAttachment) => {
    // Okno se otevře hned (jinak ho prohlížeč po čekání na odkaz zablokuje).
    const win = window.open('', '_blank');
    try {
      const url = await attachmentUrl(att);
      if (win) win.location.href = url; else window.open(url, '_blank', 'noopener');
    } catch {
      win?.close();
      toast('Přílohu se nepodařilo otevřít', 'error');
    }
  };

  const deleteAttachment = async (att: InvoiceAttachment) => {
    if (!(await confirmDialog(`Smazat přílohu ${att.file_name}?`))) return;
    try {
      await removeAttachment(att);
      toast('Příloha smazána');
    } catch {
      toast('Přílohu se nepodařilo smazat', 'error');
    }
    if (invoice) await loadAttachments(invoice.id);
  };

  const formatFileSize = (bytes?: number | null) => {
    if (!bytes) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} kB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  // -- Uložení ------------------------------------------------------------------

  const handleSave = async () => {
    if (!form.supplier_name.trim() && !form.invoice_number.trim()) return;
    setSaving(true);
    // Který krok ukládání selhal, pro hlášku uživateli.
    let saveStep = '';

    try {
      let invoiceId = invoice?.id;
      let supplierId = form.supplier_id || null;

      // Nový dodavatel z vytěžené faktury.
      if (!supplierId && newSupplier.offer && newSupplier.create && form.supplier_name.trim()) {
        saveStep = 'založení dodavatele';
        const { data: sup, error: supError } = await supabase.from('suppliers').insert({
          name: form.supplier_name.trim(),
          ico: form.supplier_ico,
          dic: form.supplier_dic,
          address: newSupplier.address,
          default_due_days: dueDaysBetween(form.invoice_date, form.due_date),
          bank_account: form.bank_account,
          iban: form.iban,
          swift: form.swift,
          created_by: user!.id,
        }).select('id').maybeSingle();
        if (supError) throw supError;
        supplierId = (sup as { id?: string } | null)?.id ?? null;
      } else if (supplierId && saveAccount.offer && saveAccount.save) {
        saveStep = 'účet dodavatele';
        const { error: accError } = await supabase.from('suppliers').update({
          bank_account: form.bank_account, iban: form.iban, swift: form.swift, updated_at: new Date().toISOString(),
        }).eq('id', supplierId);
        if (accError) throw accError;
      }

      const payload = {
        supplier_id: supplierId,
        supplier_name: form.supplier_name,
        supplier_ico: form.supplier_ico.trim(),
        supplier_dic: form.supplier_dic.trim(),
        invoice_number: form.invoice_number,
        invoice_date: form.invoice_date || todayIso(),
        taxable_date: form.taxable_date || null,
        due_date: form.due_date || todayIso(),
        total_amount: form.total_amount,
        tax_amount: form.tax_amount,
        currency: form.currency || 'CZK',
        status: form.status,
        project_id: form.project_id || null,
        job_subcontractor_id: form.job_subcontractor_id || null,
        note: form.note,
        payment_method: form.payment_method || 'bank_transfer',
        variable_symbol: form.variable_symbol.replace(/\s/g, ''),
        constant_symbol: form.constant_symbol.replace(/\s/g, ''),
        specific_symbol: form.specific_symbol.replace(/\s/g, ''),
        bank_account: form.bank_account.replace(/\s/g, ''),
        iban: form.iban.replace(/\s/g, '').toUpperCase(),
        swift: form.swift.replace(/\s/g, '').toUpperCase(),
        ...(extract.done ? { extracted_at: new Date().toISOString() } : {}),
      };

      saveStep = 'faktura';
      if (invoice) {
        const { error } = await supabase
          .from('received_invoices')
          .update({ ...payload, updated_at: new Date().toISOString() })
          .eq('id', invoice.id);
        if (error) throw error;
      } else {
        const { data, error } = await supabase
          .from('received_invoices')
          .insert({ ...payload, created_by: user!.id })
          .select('id')
          .maybeSingle();
        if (error) throw error;
        invoiceId = data?.id;
      }

      if (!invoiceId) throw new Error('No invoice ID');

      if (invoice) {
        const existingIds = items.filter(it => it.id).map(it => it.id!);
        if (existingIds.length > 0) {
          await supabase
            .from('received_invoice_items')
            .delete()
            .eq('received_invoice_id', invoice.id)
            .not('id', 'in', `(${existingIds.join(',')})`);
        } else {
          await supabase
            .from('received_invoice_items')
            .delete()
            .eq('received_invoice_id', invoice.id);
        }
      }

      saveStep = 'položky';
      const itemsToUpsert = items.map(it => ({
        ...(it.id ? { id: it.id } : {}),
        received_invoice_id: invoiceId!,
        description: it.description,
        quantity: it.quantity,
        unit: it.unit,
        unit_price: it.unit_price,
        total_price: it.total_price,
        vat_rate: it.vat_rate,
        project_id: it.project_id || null,
        warehouse_item_id: it.warehouse_item_id || null,
        // Bez skladové položky není co naskladnit – příznak by jinak položku označil za naskladněnou.
        create_receipt: it.create_receipt && Boolean(it.warehouse_item_id),
        note: it.note,
      }));

      if (itemsToUpsert.length > 0) {
        const { error: itemsError } = await supabase
          .from('received_invoice_items')
          .upsert(itemsToUpsert);
        if (itemsError) throw itemsError;
      }

      // Příjemka se vytváří jen jednou: položky naskladněné při dřívějším uložení se přeskočí.
      const receiptItems = items.filter(it => it.create_receipt && it.warehouse_item_id && !it.receipt_done);
      if (receiptItems.length > 0) {
        saveStep = 'skladová příjemka';
        const transactions = receiptItems.map(it => ({
          item_id: it.warehouse_item_id,
          project_id: it.project_id || form.project_id || null,
          type: 'in',
          quantity: it.quantity,
          note: `Příjemka z faktury ${form.invoice_number} - ${it.description}`,
          created_by: user!.id,
        }));
        const { error: txError } = await supabase
          .from('warehouse_transactions')
          .insert(transactions);
        if (txError) throw txError;

        // Množství se sčítá po skladových položkách a přičítá k aktuálnímu stavu z databáze
        // (dvě řádky faktury se stejnou skladovou položkou, stav změněný mezitím jinde).
        const addByItem = new Map<string, number>();
        for (const it of receiptItems) {
          addByItem.set(it.warehouse_item_id, (addByItem.get(it.warehouse_item_id) || 0) + Number(it.quantity || 0));
        }
        for (const [whId, addQty] of addByItem) {
          const { data: fresh } = await supabase
            .from('warehouse_items')
            .select('quantity')
            .eq('id', whId)
            .maybeSingle();
          const current = Number(fresh?.quantity ?? warehouseItems.find(w => w.id === whId)?.quantity ?? 0);
          await supabase
            .from('warehouse_items')
            .update({
              quantity: current + addQty,
              updated_at: new Date().toISOString(),
            })
            .eq('id', whId);
        }

        // Kdyby další krok ukládání selhal a uživatel uložil znovu, nesmí se naskladnit podruhé.
        setItems(prev => prev.map(it => (receiptItems.includes(it) ? { ...it, receipt_done: true } : it)));

        const n = receiptItems.length;
        toast(`Naskladněno: ${n} ${n === 1 ? 'položka' : n < 5 ? 'položky' : 'položek'}`);
      }

      if (form.status === 'paid' && form.payment_method === 'cash' && invoiceId) {
        const prevStatus = invoice?.status;
        if (prevStatus !== 'paid') {
          await supabase.from('cash_transactions').insert({
            transaction_type: 'expense',
            amount: form.total_amount,
            description: `Přijatá faktura ${form.invoice_number} – ${form.supplier_name || 'platba hotově'}`,
            note: form.note,
            source: 'received_invoice_payment',
            reference_id: invoiceId,
            performed_by: user?.id || null,
            performed_by_name: authProfile?.display_name || '',
            transaction_date: todayIso(),
            created_by: user!.id,
          });
        }
      }

      // Originál nové faktury se přiloží až teď, kdy faktura existuje.
      if (!invoice && extract.file && organization) {
        try {
          await uploadInvoiceFile({ orgId: organization.id, invoiceId, file: extract.file, userId: user?.id });
        } catch {
          toast('Faktura je uložená, ale originál se nepodařilo přiložit. Nahrajte ho v úpravě faktury.', 'error');
        }
      }

      toast(invoice ? 'Faktura aktualizována' : 'Faktura vytvořena');
      onSaved();
      onClose();
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      const message = (err as { message?: string } | null)?.message || '';
      console.error('[ReceivedInvoiceModal] uložení selhalo', err);
      if (code === 'PGRST204' || /column .* does not exist|Could not find the '.*' column/i.test(message)) {
        toast('Databáze ještě nemá sloupce pro platební údaje (migrace S42). Fakturu nejde uložit.', 'error');
      } else {
        toast(`Chyba při ukládání${saveStep ? ` (${saveStep})` : ''}${message ? `: ${message}` : ''}`, 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  const itemsTotal = items.reduce((s, it) => s + it.total_price, 0);
  const itemsTax = items.reduce((s, it) => s + (it.total_price * it.vat_rate / 100), 0);
  const receiptCount = items.filter(it => it.create_receipt && it.warehouse_item_id && !it.receipt_done).length;
  const vatRates = [...new Set([...BASE_VAT_RATES, ...items.map(it => it.vat_rate)])].sort((a, b) => a - b);
  const account = resolvePayeeAccount(form.bank_account, form.iban);
  const showAccountProblem = (form.bank_account || form.iban) && account.problem;
  const currencyLabel = form.currency === 'CZK' ? 'Kč' : form.currency;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={invoice ? 'Upravit přijatou fakturu' : 'Nová přijatá faktura'}
      size="xl"
      footer={
        <>
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-300 hover:bg-white/[0.06] rounded-lg transition"
          >
            Zrušit
          </button>
          {receiptCount > 0 && (
            <span className="text-xs text-emerald-400 font-semibold bg-emerald-500/10 px-3 py-1.5 rounded-lg">
              {receiptCount} příjemek k vytvoření
            </span>
          )}
          <button
            onClick={handleSave}
            disabled={saving || extract.busy || (!form.supplier_name.trim() && !form.invoice_number.trim())}
            className="px-5 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition disabled:opacity-50"
          >
            {saving ? 'Ukládám...' : invoice ? 'Uložit' : 'Vytvořit'}
          </button>
        </>
      }
    >
      <div className="space-y-5">
        {(!invoice || extract.file) && (
          <InvoiceExtractPanel
            state={extract}
            onFile={runExtraction}
            onRetry={() => extract.file && runExtraction(extract.file)}
            onClear={clearExtraction}
            keepsFile={!invoice}
          />
        )}

        <div className="grid grid-cols-12 gap-4">
          <div className="col-span-12 sm:col-span-5">
            <label className={labelCls} htmlFor="ri-supplier">Dodavatel *</label>
            <select
              id="ri-supplier"
              value={form.supplier_id}
              onChange={e => handleSupplierChange(e.target.value)}
              className={inputCls}
            >
              <option value="">-- vyberte dodavatele --</option>
              {suppliers.map(s => (
                <option key={s.id} value={s.id}>{s.name} ({s.default_due_days}d)</option>
              ))}
            </select>
          </div>
          <div className="col-span-12 sm:col-span-4">
            <label className={labelCls} htmlFor="ri-supplier-name">Název (manuálně)</label>
            <input
              id="ri-supplier-name"
              value={form.supplier_name}
              onChange={e => set('supplier_name', e.target.value)}
              className={inputCls}
              placeholder="Nebo zadejte ručně"
            />
          </div>
          <div className="col-span-12 sm:col-span-3">
            <label className={labelCls} htmlFor="ri-number">Číslo faktury</label>
            <input
              id="ri-number"
              value={form.invoice_number}
              onChange={e => set('invoice_number', e.target.value)}
              className={inputCls}
              placeholder="FV-2024-001"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div>
            <label className={labelCls} htmlFor="ri-ico">IČO dodavatele</label>
            <input id="ri-ico" value={form.supplier_ico} onChange={e => set('supplier_ico', e.target.value)} className={inputCls} inputMode="numeric" />
          </div>
          <div>
            <label className={labelCls} htmlFor="ri-dic">DIČ dodavatele</label>
            <input id="ri-dic" value={form.supplier_dic} onChange={e => set('supplier_dic', e.target.value)} className={inputCls} />
          </div>
          {newSupplier.offer && !form.supplier_id && (
            <label className="col-span-2 flex items-center gap-2 text-xs text-slate-300 self-end pb-3 cursor-pointer">
              <input
                type="checkbox"
                checked={newSupplier.create}
                onChange={e => setNewSupplier(prev => ({ ...prev, create: e.target.checked }))}
                className="w-4 h-4 rounded"
              />
              Založit dodavatele „{form.supplier_name || 'bez názvu'}“ do číselníku (s účtem a splatností)
            </label>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
          <div>
            <label className={labelCls} htmlFor="ri-date">Datum vystavení</label>
            <input id="ri-date" type="date" value={form.invoice_date} onChange={e => handleInvoiceDateChange(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls} htmlFor="ri-duzp">DUZP</label>
            <input id="ri-duzp" type="date" value={form.taxable_date} onChange={e => set('taxable_date', e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls} htmlFor="ri-due">Splatnost</label>
            <input id="ri-due" type="date" value={form.due_date} onChange={e => set('due_date', e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls} htmlFor="ri-total">Celkem k úhradě ({currencyLabel})</label>
            <div className="flex gap-1.5">
              <input
                id="ri-total"
                type="number"
                step="0.01"
                value={form.total_amount}
                onChange={e => set('total_amount', parseFloat(e.target.value) || 0)}
                className={inputCls}
              />
              {items.length > 0 && (
                <button
                  onClick={recalcTotals}
                  title="Přepočítat z položek včetně DPH"
                  className="px-2 py-1 text-[10px] font-bold text-blue-400 bg-blue-500/10 border border-blue-200 rounded-lg hover:bg-blue-500/20 transition whitespace-nowrap"
                >
                  Suma
                </button>
              )}
            </div>
          </div>
          <div>
            <label className={labelCls} htmlFor="ri-vat">DPH ({currencyLabel})</label>
            <input id="ri-vat" type="number" step="0.01" value={form.tax_amount} onChange={e => set('tax_amount', parseFloat(e.target.value) || 0)} className={inputCls} />
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div>
            <label className={labelCls} htmlFor="ri-status">Stav</label>
            <select id="ri-status" value={form.status} onChange={e => set('status', e.target.value)} className={inputCls}>
              <option value="draft">Koncept</option>
              <option value="pending">Ke schválení</option>
              <option value="approved">Schválená</option>
              <option value="paid">Zaplacena</option>
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="ri-project">Projekt (celá faktura)</label>
            <select id="ri-project" value={form.project_id} onChange={e => set('project_id', e.target.value)} className={inputCls}>
              <option value="">-- bez přiřazení --</option>
              {projects.map(p => <option key={p.id} value={p.id}>{p.project_name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="ri-sub">Subdodávka (párování nákladů)</label>
            <select id="ri-sub" value={form.job_subcontractor_id} onChange={e => set('job_subcontractor_id', e.target.value)} className={inputCls}>
              <option value="">-- bez párování --</option>
              {subOptions
                .filter(o => !form.project_id || o.project_id === form.project_id)
                .map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="ri-note">Poznámka</label>
            <input id="ri-note" value={form.note} onChange={e => set('note', e.target.value)} className={inputCls} />
          </div>
        </div>

        <section className="border border-white/10 rounded-xl p-4 space-y-4" aria-label="Platba">
          <div className="flex items-center gap-2">
            <Landmark className="w-4 h-4 text-slate-500" />
            <span className="text-sm font-bold text-white">Platba</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-[1fr_220px] gap-5">
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div>
                  <label className={labelCls} htmlFor="ri-method">Způsob úhrady</label>
                  <select id="ri-method" value={form.payment_method} onChange={e => set('payment_method', e.target.value)} className={inputCls}>
                    {PAYMENT_METHODS.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelCls} htmlFor="ri-currency">Měna</label>
                  <select id="ri-currency" value={form.currency} onChange={e => set('currency', e.target.value)} className={inputCls}>
                    {[...new Set([...CURRENCIES, form.currency])].map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <label className={labelCls} htmlFor="ri-account">Číslo účtu dodavatele</label>
                  <input id="ri-account" value={form.bank_account} onChange={e => set('bank_account', e.target.value)} className={inputCls} placeholder="19-2000145399/0800" />
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className={labelCls} htmlFor="ri-iban">IBAN</label>
                  <input id="ri-iban" value={form.iban} onChange={e => set('iban', e.target.value)} className={inputCls} placeholder="CZ65 0800 0000 1920 0014 5399" />
                </div>
                <div>
                  <label className={labelCls} htmlFor="ri-swift">SWIFT / BIC</label>
                  <input id="ri-swift" value={form.swift} onChange={e => set('swift', e.target.value)} className={inputCls} />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className={labelCls} htmlFor="ri-vs">Variabilní s.</label>
                  <input id="ri-vs" value={form.variable_symbol} onChange={e => set('variable_symbol', e.target.value)} className={inputCls} inputMode="numeric" />
                </div>
                <div>
                  <label className={labelCls} htmlFor="ri-ks">Konstantní s.</label>
                  <input id="ri-ks" value={form.constant_symbol} onChange={e => set('constant_symbol', e.target.value)} className={inputCls} inputMode="numeric" />
                </div>
                <div>
                  <label className={labelCls} htmlFor="ri-ss">Specifický s.</label>
                  <input id="ri-ss" value={form.specific_symbol} onChange={e => set('specific_symbol', e.target.value)} className={inputCls} inputMode="numeric" />
                </div>
              </div>
              {saveAccount.offer && form.supplier_id && (
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input type="checkbox" checked={saveAccount.save} onChange={e => setSaveAccount(prev => ({ ...prev, save: e.target.checked }))} className="w-4 h-4 rounded" />
                  Uložit tento účet k dodavateli
                </label>
              )}
              {showAccountProblem && <div className="text-xs text-amber-300" role="alert">{account.problem}</div>}
            </div>
            <div>
              <PaymentQrCode
                invoice={{ ...form, paid_amount: invoice?.paid_amount ?? 0 }}
                size={150}
                compact
              />
            </div>
          </div>
        </section>

        {invoice && (
          <div className="border border-white/10 rounded-xl overflow-hidden">
            <button
              onClick={() => setAttachmentsExpanded(!attachmentsExpanded)}
              className="w-full flex items-center justify-between px-4 py-3 bg-white/[0.04] hover:bg-white/[0.06] transition"
            >
              <div className="flex items-center gap-2">
                <Paperclip className="w-4 h-4 text-slate-500" />
                <span className="text-sm font-bold text-white">Přílohy ({attachments.length})</span>
                <span className="text-xs text-slate-500">originály faktur, PDF, obrázky</span>
              </div>
              {attachmentsExpanded ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
            </button>

            {attachmentsExpanded && (
              <div className="p-4 space-y-3">
                {attachments.length === 0 && (
                  <div className="text-center py-4 text-sm text-slate-500">Žádné přílohy. Nahrajte originál faktury.</div>
                )}
                {attachments.map(att => {
                  const isImage = att.mime_type?.startsWith('image/');
                  const isPdf = att.mime_type === 'application/pdf';
                  const canExtract = isPdf || /^image\/(jpeg|png|webp)$/.test(att.mime_type || '');
                  return (
                    <div key={att.id} className="flex items-center gap-3 p-3 rounded-xl border border-white/[0.06] bg-white/[0.02] group">
                      <div className="w-8 h-8 rounded-lg bg-white/[0.06] flex items-center justify-center shrink-0">
                        {isImage ? <ImageIcon className="w-4 h-4 text-blue-400" /> : isPdf ? <FileText className="w-4 h-4 text-red-400" /> : <FileText className="w-4 h-4 text-slate-400" />}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium text-white truncate">{att.file_name}</div>
                        <div className="text-xs text-slate-500">{formatFileSize(att.file_size)}</div>
                      </div>
                      <div className="flex items-center gap-1">
                        {canExtract && (
                          <button
                            type="button"
                            onClick={() => extractFromAttachment(att)}
                            disabled={extract.busy}
                            title="Vytěžit údaje z této přílohy pomocí AI"
                            className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-blue-300 hover:bg-blue-500/10 transition disabled:opacity-40"
                          >
                            <Sparkles className="w-3.5 h-3.5" /> Vytěžit
                          </button>
                        )}
                        <button type="button" onClick={() => openAttachment(att)} title="Otevřít"
                          className="p-1.5 rounded-lg hover:bg-blue-500/10 text-slate-400 hover:text-blue-400 transition">
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                        <button type="button" onClick={() => deleteAttachment(att)} title="Smazat"
                          className="p-1.5 rounded-lg hover:bg-red-500/10 text-slate-400 hover:text-red-400 transition">
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}

                <input ref={fileInputRef} type="file" className="hidden" onChange={handleFileUpload}
                  accept=".pdf,.png,.jpg,.jpeg,.gif,.webp,.doc,.docx,.xls,.xlsx,.txt,.csv,.isdoc,.xml" />
                <button
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploadingFile}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border-2 border-dashed border-white/10 text-sm font-medium text-slate-500 hover:border-blue-300 hover:text-blue-400 hover:bg-blue-500/10 transition disabled:opacity-50"
                >
                  <Upload className="w-4 h-4" />
                  {uploadingFile ? 'Nahrávám...' : 'Nahrát přílohu'}
                </button>
              </div>
            )}
          </div>
        )}

        <div className="border border-white/10 rounded-xl overflow-hidden">
          <button
            onClick={() => setItemsExpanded(!itemsExpanded)}
            className="w-full flex items-center justify-between px-4 py-3 bg-white/[0.04] hover:bg-white/[0.06] transition"
          >
            <div className="flex items-center gap-2">
              <Package className="w-4 h-4 text-slate-500" />
              <span className="text-sm font-bold text-white">
                Položky faktury ({items.length})
              </span>
              {itemsTotal > 0 && (
                <span className="text-xs font-semibold text-slate-500">
                  - základ {Math.round(itemsTotal).toLocaleString('cs-CZ')} {currencyLabel}
                  {itemsTax > 0 && ` + DPH ${Math.round(itemsTax).toLocaleString('cs-CZ')} ${currencyLabel}`}
                </span>
              )}
            </div>
            {itemsExpanded ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
          </button>

          {itemsExpanded && (
            <div className="p-4 space-y-3">
              {items.length === 0 && (
                <div className="text-center py-6 text-sm text-slate-400">
                  Žádné položky. Můžete zadat fakturu jako celek nebo přidat položky.
                </div>
              )}

              {items.map((item, idx) => (
                <div key={idx} className="p-3 rounded-xl border border-white/[0.06] bg-white/[0.04] space-y-3">
                  <div className="flex items-start gap-3">
                    <div className="flex-1 grid grid-cols-12 gap-2">
                      <div className="col-span-12 sm:col-span-4">
                        <label className="block text-[10px] font-semibold text-slate-500 mb-1">Popis</label>
                        <input
                          value={item.description}
                          onChange={e => updateItem(idx, { description: e.target.value })}
                          className="w-full px-2.5 py-2 rounded-lg border border-white/10 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                          placeholder="Popis položky"
                        />
                        {item.note && <div className="text-[10px] text-slate-500 mt-1 truncate">{item.note}</div>}
                      </div>
                      <div className="col-span-6 sm:col-span-2">
                        <label className="block text-[10px] font-semibold text-slate-500 mb-1">Množství</label>
                        <div className="flex gap-1">
                          <input
                            type="number"
                            value={item.quantity}
                            onChange={e => updateItem(idx, { quantity: parseFloat(e.target.value) || 0 })}
                            className="w-full px-2.5 py-2 rounded-lg border border-white/10 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                          />
                          <input
                            value={item.unit}
                            onChange={e => updateItem(idx, { unit: e.target.value })}
                            className="w-14 px-2 py-2 rounded-lg border border-white/10 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 text-center"
                          />
                        </div>
                      </div>
                      <div className="col-span-6 sm:col-span-2">
                        <label className="block text-[10px] font-semibold text-slate-500 mb-1">Cena/j bez DPH</label>
                        <input
                          type="number"
                          value={item.unit_price}
                          onChange={e => updateItem(idx, { unit_price: parseFloat(e.target.value) || 0 })}
                          className="w-full px-2.5 py-2 rounded-lg border border-white/10 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                        />
                      </div>
                      <div className="col-span-6 sm:col-span-2">
                        <label className="block text-[10px] font-semibold text-slate-500 mb-1">DPH</label>
                        <select
                          value={item.vat_rate}
                          onChange={e => updateItem(idx, { vat_rate: parseFloat(e.target.value) })}
                          className="w-full px-2.5 py-2 rounded-lg border border-white/10 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                        >
                          {vatRates.map(v => (
                            <option key={v} value={v}>{v} %</option>
                          ))}
                        </select>
                      </div>
                      <div className="col-span-6 sm:col-span-2">
                        <label className="block text-[10px] font-semibold text-slate-500 mb-1">Celkem bez DPH</label>
                        <div className="px-2.5 py-2 rounded-lg bg-navy-800/60 border border-white/[0.08] text-xs font-bold text-white">
                          {item.total_price.toLocaleString('cs-CZ', { maximumFractionDigits: 2 })} {currencyLabel}
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={() => removeItem(idx)}
                      className="mt-5 p-1.5 rounded-lg hover:bg-red-500/10 text-slate-400 hover:text-red-500 transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-12 gap-2">
                    <div className="col-span-12 sm:col-span-4">
                      <label className="block text-[10px] font-semibold text-slate-500 mb-1">Projekt</label>
                      <select
                        value={item.project_id}
                        onChange={e => updateItem(idx, { project_id: e.target.value })}
                        className="w-full px-2.5 py-2 rounded-lg border border-white/10 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                      >
                        <option value="">-- z hlavičky --</option>
                        {projects.map(p => <option key={p.id} value={p.id}>{p.project_name}</option>)}
                      </select>
                    </div>
                    <div className="col-span-12 sm:col-span-4">
                      <label className="block text-[10px] font-semibold text-slate-500 mb-1">Skladová položka</label>
                      <select
                        value={item.warehouse_item_id}
                        onChange={e => updateItem(idx, { warehouse_item_id: e.target.value })}
                        disabled={item.receipt_done}
                        className="w-full px-2.5 py-2 rounded-lg border border-white/10 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60"
                      >
                        <option value="">-- nepropojeno --</option>
                        {warehouseItems.map(w => (
                          <option key={w.id} value={w.id}>{w.name} ({w.quantity} {w.unit})</option>
                        ))}
                      </select>
                    </div>
                    <div className="col-span-12 sm:col-span-4 flex items-end pb-0.5">
                      {item.receipt_done ? (
                        <span
                          className="flex items-center gap-2 text-xs font-semibold text-emerald-400"
                          title="Zboží z této položky už bylo naskladněno. Další uložení faktury ho znovu nenaskladní; opravu množství proveďte ve Skladu."
                        >
                          <CheckCircle className="w-4 h-4" /> Naskladněno
                        </span>
                      ) : (
                        <label className="flex items-center gap-2 cursor-pointer group">
                          <input
                            type="checkbox"
                            checked={item.create_receipt}
                            onChange={e => updateItem(idx, { create_receipt: e.target.checked })}
                            disabled={!item.warehouse_item_id}
                            className="w-4 h-4 rounded border-slate-300 text-emerald-400 focus:ring-emerald-500 disabled:opacity-40"
                          />
                          <span className={`text-xs font-semibold ${item.create_receipt && item.warehouse_item_id ? 'text-emerald-400' : 'text-slate-500'} ${!item.warehouse_item_id ? 'opacity-40' : ''}`}>
                            Vytvořit skladovou příjemku
                          </span>
                        </label>
                      )}
                    </div>
                  </div>
                </div>
              ))}

              <button
                onClick={addItem}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border-2 border-dashed border-white/10 text-sm font-medium text-slate-500 hover:border-blue-300 hover:text-blue-400 hover:bg-blue-500/10 transition"
              >
                <Plus className="w-4 h-4" /> Přidat položku
              </button>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

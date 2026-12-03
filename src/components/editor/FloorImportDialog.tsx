import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, FileText, ImageOff, Loader2, Plus, RotateCw, Upload, X } from 'lucide-react';
import Modal from '../ui/Modal';
import { plural } from '../../lib/money';
import {
  ACCEPTED_FLOOR_FILE_TYPES,
  canvasToBlob,
  floorImportConfirmLabel,
  imageFileToCanvas,
  imageFileToFloorRaster,
  importedFloorName,
  isPdfFile,
  isSupportedFloorFile,
  openPdf,
  pdfPageToFloorRaster,
  releaseCanvas,
} from '../../lib/floorImport';
import type { FloorRotation, ImportedFloorPage, PdfHandle } from '../../lib/floorImport';
import { rotateRoomLabels, type RoomLabel } from '../../lib/designWizard/roomLabels';

interface FloorImportDialogProps {
  open: boolean;
  /** Počet pater, která už v návrhu jsou. Od něj se číslují výchozí názvy. */
  existingFloorCount: number;
  /**
   * Název stávajícího patra bez podkladu. Je-li zadán, první vybraná strana
   * nové patro nezakládá, ale doplní tohle, a další se číslují o jedno níž.
   */
  firstPageName?: string;
  /** Soubory přetažené na editor ještě před otevřením dialogu. */
  initialFiles?: File[];
  onClose: () => void;
  /** Rodič nahraje rastry a založí patra. Dokud neskončí, dialog je zamčený. */
  onImport: (pages: ImportedFloorPage[]) => Promise<void> | void;
}

/** Delší strana náhledu v pixelech. */
const THUMB_SIZE = 320;
/** Kolik stran PDF se do mřížky přidává najednou. */
const PDF_PAGE_BATCH = 30;

interface SourceEntry {
  id: string;
  file: File;
  kind: 'image' | 'pdf';
  status: 'loading' | 'ready';
  pageCount: number;
  /** Kolik stran PDF je už v mřížce. */
  shownPages: number;
}

interface PageItem {
  id: string;
  sourceId: string;
  /** Strana PDF od 1, u obrázku null. */
  page: number | null;
  /** Pořadí zaškrtnutí, null = nevybráno. */
  order: number | null;
  /** Název přepsaný uživatelem, null = čísluje se automaticky. */
  customName: string | null;
  rotation: FloorRotation;
  thumbUrl: string | null;
  thumbStatus: 'pending' | 'ready' | 'error';
}

type BusyState = { phase: 'prepare'; current: number; total: number } | { phase: 'import' } | null;

let idCounter = 0;
const newId = () => `floor-src-${++idCounter}`;
const fileKey = (file: File) => `${file.name}|${file.size}|${file.lastModified}`;
const errorText = (err: unknown, fallback: string) =>
  err instanceof Error && err.message ? err.message : fallback;

function pdfPageItems(sourceId: string, from: number, to: number, selectFirst: boolean, order: number): PageItem[] {
  const items: PageItem[] = [];
  for (let page = from; page <= to; page += 1) {
    items.push({
      id: `${sourceId}:${page}`,
      sourceId,
      page,
      order: selectFirst && page === 1 ? order : null,
      customName: null,
      rotation: 0,
      thumbUrl: null,
      thumbStatus: 'pending',
    });
  }
  return items;
}

export default function FloorImportDialog({
  open,
  existingFloorCount,
  firstPageName,
  initialFiles,
  onClose,
  onImport,
}: FloorImportDialogProps) {
  const [sources, setSources] = useState<SourceEntry[]>([]);
  const [items, setItems] = useState<PageItem[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState<BusyState>(null);
  const [dragActive, setDragActive] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  // Každé otevření dialogu je nová relace. Výsledky asynchronní práce, která
  // doběhne až po zavření, se podle čísla relace zahodí.
  const sessionRef = useRef(0);
  const pdfHandlesRef = useRef(new Map<string, PdfHandle>());
  const thumbUrlsRef = useRef(new Set<string>());
  const knownFilesRef = useRef(new Map<string, string>());
  const consumedInitialRef = useRef(new WeakSet<File>());
  const orderCounterRef = useRef(0);
  const thumbStartedRef = useRef(new Set<string>());
  const thumbPumpRunningRef = useRef(false);

  const openRef = useRef(open);
  const busyRef = useRef(false);
  const itemsRef = useRef(items);
  const sourcesRef = useRef(sources);
  const onCloseRef = useRef(onClose);
  openRef.current = open;
  itemsRef.current = items;
  sourcesRef.current = sources;
  onCloseRef.current = onClose;

  const releaseAll = useCallback(() => {
    sessionRef.current += 1;
    for (const handle of pdfHandlesRef.current.values()) void handle.destroy();
    pdfHandlesRef.current.clear();
    for (const url of thumbUrlsRef.current) URL.revokeObjectURL(url);
    thumbUrlsRef.current.clear();
    knownFilesRef.current.clear();
    thumbStartedRef.current.clear();
    consumedInitialRef.current = new WeakSet<File>();
    orderCounterRef.current = 0;
    busyRef.current = false;
  }, []);

  // Zavření nebo odpojení uvolní PDF a náhledy a vrátí dialog do výchozího
  // stavu. Uklízí se při zavření, ne až při dalším otevření: jinak by se po
  // otevření na okamžik ukázaly staré položky s už uvolněnými náhledy.
  useEffect(() => {
    if (!open) return;
    return () => {
      releaseAll();
      setSources([]);
      setItems([]);
      setErrors([]);
      setBusy(null);
      setDragActive(false);
    };
  }, [open, releaseAll]);

  const addFiles = useCallback((files: File[]) => {
    if (busyRef.current || files.length === 0) return;
    const session = sessionRef.current;
    setErrors([]);
    const rejected: string[] = [];
    const newSources: SourceEntry[] = [];
    const newItems: PageItem[] = [];

    for (const file of files) {
      if (!isSupportedFloorFile(file)) {
        rejected.push(file.name || 'bez názvu');
        continue;
      }
      const key = fileKey(file);
      if (knownFilesRef.current.has(key)) continue;
      const id = newId();
      knownFilesRef.current.set(key, id);

      if (!isPdfFile(file)) {
        newSources.push({ id, file, kind: 'image', status: 'ready', pageCount: 1, shownPages: 1 });
        newItems.push({
          id: `${id}:img`,
          sourceId: id,
          page: null,
          order: ++orderCounterRef.current,
          customName: null,
          rotation: 0,
          thumbUrl: null,
          thumbStatus: 'pending',
        });
        continue;
      }

      newSources.push({ id, file, kind: 'pdf', status: 'loading', pageCount: 0, shownPages: 0 });
      // Pořadí se rezervuje hned, aby jednostránkové PDF nepředběhly soubory přidané po něm.
      const reservedOrder = ++orderCounterRef.current;
      openPdf(file).then(
        (handle) => {
          // Dialog se mezitím zavřel nebo uživatel soubor odebral.
          if (sessionRef.current !== session || knownFilesRef.current.get(key) !== id) {
            void handle.destroy();
            return;
          }
          pdfHandlesRef.current.set(id, handle);
          const shownPages = Math.min(handle.pageCount, PDF_PAGE_BATCH);
          setSources((prev) =>
            prev.map((s) =>
              s.id === id ? { ...s, status: 'ready', pageCount: handle.pageCount, shownPages } : s,
            ),
          );
          setItems((prev) => [
            ...prev,
            ...pdfPageItems(id, 1, shownPages, handle.pageCount === 1, reservedOrder),
          ]);
        },
        (err: unknown) => {
          if (sessionRef.current !== session) return;
          if (knownFilesRef.current.get(key) === id) knownFilesRef.current.delete(key);
          setSources((prev) => prev.filter((s) => s.id !== id));
          setErrors((prev) => [...prev, errorText(err, `Soubor „${file.name}“ se nepodařilo otevřít.`)]);
        },
      );
    }

    if (newSources.length > 0) setSources((prev) => [...prev, ...newSources]);
    if (newItems.length > 0) setItems((prev) => [...prev, ...newItems]);
    if (rejected.length > 0) {
      const message =
        rejected.length === 1
          ? `Soubor „${rejected[0]}“ nelze použít. Podporované formáty jsou PNG, JPG, WebP a PDF.`
          : `Tyto soubory nelze použít: ${rejected.join(', ')}. Podporované formáty jsou PNG, JPG, WebP a PDF.`;
      setErrors((prev) => [...prev, message]);
    }
  }, []);

  // Soubory předané rodičem. Každý objekt File se vezme jen jednou za relaci,
  // takže nevadí ani pole, které rodič při každém vykreslení vytváří znovu.
  useEffect(() => {
    if (!open || !initialFiles || initialFiles.length === 0) return;
    const fresh = initialFiles.filter((f) => !consumedInitialRef.current.has(f));
    if (fresh.length === 0) return;
    fresh.forEach((f) => consumedInitialRef.current.add(f));
    addFiles(fresh);
  }, [open, initialFiles, addFiles]);

  const removeSource = useCallback((id: string) => {
    const source = sourcesRef.current.find((s) => s.id === id);
    if (source) knownFilesRef.current.delete(fileKey(source.file));
    const handle = pdfHandlesRef.current.get(id);
    if (handle) {
      pdfHandlesRef.current.delete(id);
      void handle.destroy();
    }
    const urls: string[] = [];
    for (const item of itemsRef.current) {
      if (item.sourceId === id && item.thumbUrl) urls.push(item.thumbUrl);
    }
    setItems((prev) => prev.filter((i) => i.sourceId !== id));
    setSources((prev) => prev.filter((s) => s.id !== id));
    // Adresy náhledů se uvolní až poté, co obrázky zmizí ze stránky.
    setTimeout(() => {
      for (const url of urls) {
        URL.revokeObjectURL(url);
        thumbUrlsRef.current.delete(url);
      }
    }, 0);
  }, []);

  // Náhledy se vykreslují po jednom, aby velké PDF nezablokovalo záložku.
  const pumpThumbnails = useCallback(async () => {
    if (thumbPumpRunningRef.current) return;
    thumbPumpRunningRef.current = true;
    try {
      for (;;) {
        if (!openRef.current || busyRef.current) break;
        const next = itemsRef.current.find(
          (i) => i.thumbStatus === 'pending' && !thumbStartedRef.current.has(i.id),
        );
        if (!next) break;
        const session = sessionRef.current;
        thumbStartedRef.current.add(next.id);
        const source = sourcesRef.current.find((s) => s.id === next.sourceId);
        const handle = pdfHandlesRef.current.get(next.sourceId);

        let url: string | null = null;
        let failure: unknown = null;
        try {
          let canvas: HTMLCanvasElement | null = null;
          if (next.page === null && source) canvas = await imageFileToCanvas(source.file);
          else if (next.page !== null && handle) canvas = await handle.renderPage(next.page, THUMB_SIZE);
          if (canvas) {
            try {
              const { blob } = await canvasToBlob(canvas, {
                rotation: 0,
                maxDim: THUMB_SIZE,
                type: 'image/jpeg',
                quality: 0.8,
              });
              url = URL.createObjectURL(blob);
            } finally {
              releaseCanvas(canvas);
            }
          }
        } catch (err) {
          failure = err;
        }

        const stillThere =
          sessionRef.current === session && itemsRef.current.some((i) => i.id === next.id);
        if (!stillThere) {
          if (url) URL.revokeObjectURL(url);
        } else if (!url && next.page === null) {
          // Obrázek, který nejde načíst, by selhal i při potvrzení: rovnou pryč s hláškou.
          removeSource(next.sourceId);
          const message = errorText(failure, `Obrázek „${source?.file.name ?? ''}“ se nepodařilo načíst.`);
          setErrors((prev) => [...prev, message]);
        } else {
          if (url) thumbUrlsRef.current.add(url);
          const thumbUrl = url;
          setItems((prev) =>
            prev.map((i) =>
              i.id === next.id ? { ...i, thumbUrl, thumbStatus: thumbUrl ? 'ready' : 'error' } : i,
            ),
          );
        }
        // Krátká pauza, ať se mezi náhledy stihne překreslit rozhraní.
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    } finally {
      thumbPumpRunningRef.current = false;
    }
  }, [removeSource]);

  useEffect(() => {
    if (open && !busy) void pumpThumbnails();
  }, [open, busy, items, sources, pumpThumbnails]);

  const requestClose = useCallback(() => {
    if (busyRef.current) return;
    onCloseRef.current();
  }, []);

  // Dialog je modální i pro klávesnici a přetahování: klávesy se nedostanou
  // ke zkratkám editoru pod ním a soubor puštěný kamkoli do okna se přidá,
  // místo aby ho prohlížeč otevřel.
  useEffect(() => {
    if (!open) return;
    contentRef.current?.focus({ preventScroll: true });
    let dragDepth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');

    const onKeyDown = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        requestClose();
      }
    };
    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragDepth += 1;
      if (!busyRef.current) setDragActive(true);
    };
    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) setDragActive(false);
    };
    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = busyRef.current ? 'none' : 'copy';
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      dragDepth = 0;
      setDragActive(false);
      addFiles(Array.from(e.dataTransfer?.files ?? []));
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('dragenter', onDragEnter, true);
    window.addEventListener('dragleave', onDragLeave, true);
    window.addEventListener('dragover', onDragOver, true);
    window.addEventListener('drop', onDrop, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('dragenter', onDragEnter, true);
      window.removeEventListener('dragleave', onDragLeave, true);
      window.removeEventListener('dragover', onDragOver, true);
      window.removeEventListener('drop', onDrop, true);
    };
  }, [open, addFiles, requestClose]);

  // Vybrané položky v pořadí zaškrtnutí a jejich názvy.
  const selected = useMemo(
    () =>
      items
        .filter((i): i is PageItem & { order: number } => i.order !== null)
        .sort((a, b) => a.order - b.order),
    [items],
  );
  const floorNames = useMemo(() => {
    const names = new Map<string, { position: number; auto: string; final: string }>();
    selected.forEach((item, index) => {
      const auto = importedFloorName(index, existingFloorCount, firstPageName);
      names.set(item.id, { position: index + 1, auto, final: item.customName?.trim() || auto });
    });
    return names;
  }, [selected, existingFloorCount, firstPageName]);

  const patchItem = (id: string, patch: Partial<PageItem>) =>
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...patch } : i)));

  const toggleItem = (id: string) => {
    const nextOrder = ++orderCounterRef.current;
    setItems((prev) =>
      prev.map((i) => (i.id === id ? { ...i, order: i.order === null ? nextOrder : null } : i)),
    );
  };

  const rotateItem = (id: string) =>
    setItems((prev) =>
      prev.map((i) =>
        i.id === id ? { ...i, rotation: ((i.rotation + 90) % 360) as FloorRotation } : i,
      ),
    );

  const showMorePages = (id: string) => {
    const source = sourcesRef.current.find((s) => s.id === id);
    if (!source || source.shownPages >= source.pageCount) return;
    const to = Math.min(source.pageCount, source.shownPages + PDF_PAGE_BATCH);
    const added = pdfPageItems(id, source.shownPages + 1, to, false, 0);
    setSources((prev) => prev.map((s) => (s.id === id ? { ...s, shownPages: to } : s)));
    setItems((prev) => [...prev, ...added]);
  };

  const handleConfirm = async () => {
    if (busyRef.current || selected.length === 0) return;
    const session = sessionRef.current;
    const plan = selected.map((item, index) => ({
      item,
      name:
        floorNames.get(item.id)?.final ?? importedFloorName(index, existingFloorCount, firstPageName),
      source: sources.find((s) => s.id === item.sourceId),
    }));
    busyRef.current = true;
    setErrors([]);
    setBusy({ phase: 'prepare', current: 1, total: plan.length });

    const pages: ImportedFloorPage[] = [];
    try {
      for (let index = 0; index < plan.length; index += 1) {
        const { item, name, source } = plan[index];
        setBusy({ phase: 'prepare', current: index + 1, total: plan.length });
        // Průběh se musí stihnout vykreslit dřív, než začne těžký výpočet.
        await new Promise((resolve) => setTimeout(resolve, 30));
        if (sessionRef.current !== session) return;
        if (!source) throw new Error('Vybraný soubor už není k dispozici.');

        let raster: { blob: Blob; width: number; height: number };
        let pageWidthMm: number | undefined;
        let drawingRatios: number[] | undefined;
        let roomLabels: RoomLabel[] | undefined;
        if (item.page === null) {
          raster = await imageFileToFloorRaster(source.file, item.rotation);
        } else {
          const handle = pdfHandlesRef.current.get(source.id);
          if (!handle) throw new Error(`Soubor „${source.file.name}“ už není otevřený.`);
          raster = await pdfPageToFloorRaster(handle, item.page, item.rotation);
          try {
            // Rozměr listu a měřítko z textu: průvodce z nich nastaví měřítko bez klikání.
            const info = await handle.pageInfo(item.page);
            pageWidthMm = item.rotation === 90 || item.rotation === 270 ? info.heightMm : info.widthMm;
            drawingRatios = info.ratios;
            roomLabels = rotateRoomLabels(info.roomLabels, item.rotation);
          } catch {
            // Bez těchto údajů se měřítko zadá ručně dvěma body.
          }
        }
        if (sessionRef.current !== session) return;
        pages.push({
          name,
          blob: raster.blob,
          width: raster.width,
          height: raster.height,
          sourceName: source.file.name,
          sourcePage: item.page,
          ...(pageWidthMm ? { pageWidthMm } : {}),
          ...(drawingRatios && drawingRatios.length > 0 ? { drawingRatios } : {}),
          ...(roomLabels && roomLabels.length > 0 ? { roomLabels } : {}),
        });
      }
    } catch (err) {
      if (sessionRef.current !== session) return;
      const failed = plan[pages.length];
      const where =
        failed?.source && failed.item.page !== null ? `${failed.source.file.name}: ` : '';
      busyRef.current = false;
      setBusy(null);
      setErrors([`${where}${errorText(err, 'Půdorys se nepodařilo připravit.')}`]);
      return;
    }

    setBusy({ phase: 'import' });
    try {
      await onImport(pages);
    } catch (err) {
      if (sessionRef.current !== session) return;
      busyRef.current = false;
      setBusy(null);
      setErrors([errorText(err, 'Půdorysy se nepodařilo přidat. Zkuste to prosím znovu.')]);
      return;
    }
    if (sessionRef.current !== session) return;
    busyRef.current = false;
    setBusy(null);
    onCloseRef.current();
  };

  // Obrázky jdoucí po sobě sdílejí jednu mřížku, každé PDF má vlastní rámeček.
  const sections = useMemo(() => {
    type Section =
      | { kind: 'images'; key: string; sources: SourceEntry[] }
      | { kind: 'pdf'; key: string; source: SourceEntry };
    const result: Section[] = [];
    for (const source of sources) {
      const last = result[result.length - 1];
      if (source.kind === 'pdf') result.push({ kind: 'pdf', key: source.id, source });
      else if (last?.kind === 'images') last.sources.push(source);
      else result.push({ kind: 'images', key: source.id, sources: [source] });
    }
    return result;
  }, [sources]);

  const isBusy = busy !== null;
  const hasSources = sources.length > 0;
  const gridClass = 'grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5';
  const openPicker = () => fileInputRef.current?.click();

  const secondaryButton =
    'inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-white/10 bg-white/[0.04] text-sm font-bold text-slate-300 hover:bg-white/[0.08] transition disabled:opacity-50 disabled:cursor-not-allowed';
  const primaryButton =
    'inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-bold hover:bg-blue-700 transition disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-blue-600';

  const footer = (
    <div className="flex w-full flex-col gap-3">
      {errors.length > 0 && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-sm text-red-200"
        >
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-red-400" />
          <div className="min-w-0 flex-1 space-y-1 max-h-24 overflow-y-auto">
            {errors.map((message, index) => (
              <p key={index} className="break-words">{message}</p>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setErrors([])}
            aria-label="Zavřít hlášení"
            className="p-1 -m-1 rounded-lg text-red-300 hover:text-white hover:bg-white/10 transition shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {busy && (
        <p aria-live="polite" className="flex items-center gap-2 text-sm font-semibold text-blue-300">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          {busy.phase === 'prepare'
            ? `Připravuji ${busy.current} z ${busy.total}…`
            : 'Přidávám patra do návrhu…'}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {hasSources && (
          <button type="button" onClick={openPicker} disabled={isBusy} className={secondaryButton}>
            <Plus className="w-4 h-4" />
            Přidat další soubor
          </button>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2 ml-auto">
          <button type="button" onClick={requestClose} disabled={isBusy} className={secondaryButton}>
            Zrušit
          </button>
          <button
            type="button"
            onClick={() => void handleConfirm()}
            disabled={isBusy || selected.length === 0}
            className={primaryButton}
          >
            {isBusy && <Loader2 className="w-4 h-4 animate-spin" />}
            {floorImportConfirmLabel(selected.length)}
          </button>
        </div>
      </div>
    </div>
  );

  const renderCard = (item: PageItem, source: SourceEntry) => {
    const isSelected = item.order !== null;
    const naming = floorNames.get(item.id);
    const caption = item.page === null ? source.file.name : `${source.file.name} · strana ${item.page}`;
    const what = item.page === null ? `obrázek ${source.file.name}` : `stranu ${item.page} souboru ${source.file.name}`;
    return (
      <div
        key={item.id}
        data-floor-item={item.id}
        className={`flex flex-col gap-2 rounded-xl border p-2 transition ${
          isSelected ? 'border-blue-500 bg-blue-500/10' : 'border-white/[0.06] bg-white/[0.03]'
        }`}
      >
        <div className="relative">
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            onClick={() => toggleItem(item.id)}
            disabled={isBusy}
            className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg bg-white p-1.5 disabled:cursor-not-allowed"
          >
            {item.thumbStatus === 'ready' && item.thumbUrl ? (
              <img
                src={item.thumbUrl}
                alt=""
                draggable={false}
                className="max-h-full max-w-full object-contain"
                style={{ transform: `rotate(${item.rotation}deg)` }}
              />
            ) : item.thumbStatus === 'error' ? (
              <span className="flex flex-col items-center gap-1 px-2 text-center text-[11px] font-semibold text-slate-500">
                <ImageOff className="w-6 h-6" />
                Náhled není k dispozici
              </span>
            ) : (
              <Loader2 className="w-6 h-6 animate-spin text-slate-400" />
            )}
          </button>
          <input
            type="checkbox"
            checked={isSelected}
            onChange={() => toggleItem(item.id)}
            disabled={isBusy}
            aria-label={`Vybrat ${what}`}
            className="absolute left-2 top-2 h-5 w-5 cursor-pointer rounded accent-blue-600 shadow ring-1 ring-black/20 disabled:cursor-not-allowed"
          />
          {item.page === null && (
            <button
              type="button"
              onClick={() => removeSource(source.id)}
              disabled={isBusy}
              aria-label={`Odebrat obrázek ${source.file.name}`}
              title="Odebrat"
              className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-lg bg-slate-900/80 text-slate-200 hover:bg-slate-900 hover:text-white transition disabled:opacity-50"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          {naming && (
            <span
              title="Pořadí, ve kterém se patra přidají"
              className="absolute bottom-1.5 right-1.5 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-blue-600 px-1.5 text-[11px] font-bold text-white shadow"
            >
              {naming.position}
            </span>
          )}
        </div>
        <input
          type="text"
          value={isSelected ? item.customName ?? naming?.auto ?? '' : ''}
          onChange={(e) => patchItem(item.id, { customName: e.target.value })}
          onBlur={() => {
            if (item.customName !== null && item.customName.trim() === '') patchItem(item.id, { customName: null });
          }}
          disabled={!isSelected || isBusy}
          maxLength={60}
          placeholder={isSelected ? 'Název patra' : 'Nevybráno'}
          aria-label={`Název patra pro ${what}`}
          className="w-full min-w-0 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-sm font-semibold text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 disabled:opacity-50"
        />
        <button
          type="button"
          onClick={() => rotateItem(item.id)}
          disabled={isBusy}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1.5 text-xs font-bold text-slate-300 hover:bg-white/[0.08] transition disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <RotateCw className="w-3.5 h-3.5 shrink-0" />
          Otočit o 90°
        </button>
        <p className="flex min-w-0 text-[11px] text-slate-500" title={caption}>
          <span className="truncate">{source.file.name}</span>
          {item.page !== null && <span className="shrink-0">{`\u00a0· strana ${item.page}`}</span>}
        </p>
      </div>
    );
  };

  const renderPdfHeader = (source: SourceEntry) => {
    const anySelected = items.some((i) => i.sourceId === source.id && i.order !== null);
    return (
      <div className="flex items-center gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-500/15">
          {source.status === 'loading' ? (
            <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
          ) : (
            <FileText className="w-4 h-4 text-blue-400" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold text-white" title={source.file.name}>{source.file.name}</p>
          <p className="text-xs text-slate-400">
            {source.status === 'loading' ? (
              'Načítám PDF…'
            ) : (
              <>
                {plural(source.pageCount, 'strana', 'strany', 'stran')}
                {source.pageCount > 1 && !anySelected && (
                  <span className="font-semibold text-amber-400"> · Vyberte stránky s půdorysem</span>
                )}
              </>
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => removeSource(source.id)}
          disabled={isBusy}
          aria-label={`Odebrat soubor ${source.file.name}`}
          title="Odebrat soubor"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-white/[0.08] hover:text-white transition disabled:opacity-50"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    );
  };

  return (
    <Modal open={open} onClose={requestClose} title="Nahrát půdorys" size="xl" footer={footer}>
      <div ref={contentRef} tabIndex={-1} className="outline-none">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ACCEPTED_FLOOR_FILE_TYPES}
          className="hidden"
          onChange={(e) => {
            addFiles(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />

        {!hasSources ? (
          <div
            className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-5 py-10 text-center transition sm:py-14 ${
              dragActive ? 'border-blue-400 bg-blue-500/10' : 'border-white/15 bg-white/[0.03]'
            }`}
          >
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-500/15">
              <Upload className="w-7 h-7 text-blue-400" />
            </div>
            <p className="text-lg font-bold text-white">Přetáhněte sem půdorys</p>
            <p className="mt-1 text-sm text-slate-400">nebo ho vyberte ze svého zařízení</p>
            <button type="button" onClick={openPicker} className={`${primaryButton} mt-5`}>
              <Upload className="w-4 h-4" />
              Vybrat soubor
            </button>
            <p className="mt-5 max-w-sm text-xs text-slate-500">
              PNG, JPG, WebP nebo PDF. U PDF vyberete stránky, každá se stane jedním patrem.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {dragActive && (
              <div className="rounded-xl border-2 border-dashed border-blue-400 bg-blue-500/10 px-4 py-3 text-center text-sm font-bold text-blue-300">
                Pusťte soubory sem, přidají se k výběru
              </div>
            )}
            {sections.map((section) => {
              if (section.kind === 'images') {
                return (
                  <div key={section.key} className={gridClass}>
                    {section.sources.flatMap((source) =>
                      items.filter((i) => i.sourceId === source.id).map((item) => renderCard(item, source)),
                    )}
                  </div>
                );
              }
              const { source } = section;
              const cards = items.filter((i) => i.sourceId === source.id).map((item) => renderCard(item, source));
              return (
                <div
                  key={section.key}
                  className="space-y-3 rounded-2xl border border-white/[0.06] bg-white/[0.03] p-2.5 sm:p-3"
                >
                  {renderPdfHeader(source)}
                  {cards.length > 0 && <div className={gridClass}>{cards}</div>}
                  {source.status === 'ready' && source.shownPages < source.pageCount && (
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => showMorePages(source.id)}
                        disabled={isBusy}
                        className={secondaryButton}
                      >
                        Zobrazit další strany
                      </button>
                      <span className="text-xs text-slate-500">
                        Zobrazeno {source.shownPages} z {source.pageCount}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}

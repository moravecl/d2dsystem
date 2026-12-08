import { confirmDialog } from '../../lib/dialogs';
import { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { Upload, Trash2, RotateCcw, Redo2, Check, Plus, Pencil, X, Copy, DoorOpen, Image as ImageIcon, ArrowLeft, PanelRightOpen, ChevronDown, ChevronUp, Square, Sun, Layers, Printer, History, Loader2, Lock, AlertTriangle, Magnet, Wand2, SlidersHorizontal } from 'lucide-react';
import { useDesignVersions } from '../../hooks/useDesignVersions';
import { useDesignElementTypes } from '../../hooks/useDesignElementTypes';
import { useProjectDesignElements } from '../../hooks/useProjectDesignElements';
import SymbolPalette from '../../components/editor/SymbolPalette';
import ElementTypeGlyph from '../../components/editor/ElementTypeGlyph';
import FloorImportDialog from '../../components/editor/FloorImportDialog';
import { useCategoryColors } from '../../hooks/useCategoryColors';
import type { DesignVersion } from '../../hooks/useDesignVersions';
import VersionHistoryDrawer from '../../components/ui/VersionHistoryDrawer';
import type { VersionItem } from '../../components/ui/VersionHistoryDrawer';
import { useHeader } from '../../contexts/HeaderContext';
import { useAuth } from '../../contexts/AuthContext';
import { useSiteDesign } from '../../hooks/useSiteDesign';
import { versionTitle } from '../../hooks/useSiteDesign';
import { usePinchZoom } from '../../hooks/usePinchZoom';
import SiteModeBar from '../../components/designer/site/SiteModeBar';
import { SiteBaselineDialog, SiteSaveResultDialog } from '../../components/designer/site/SiteDialogs';
import { SiteNoteSheet, SiteNotesLayer } from '../../components/designer/site/SiteNotes';
import { newSiteNote, parseSiteNotes, type SiteNote } from '../../lib/siteDesign/siteNotes';
import type { SiteSaveResult } from '../../hooks/useSiteDesign';
import type { SiteElementLike } from '../../lib/siteDesign/siteDiff';
import { useToast } from '../../components/ui/Toast';
import { supabase } from '../../lib/supabase';
import { useCatalogData } from '../../hooks/useCatalogData';
import { useProjectState } from '../../hooks/useProjectState';
import { useMaterials } from '../../hooks/useMaterials';
import { useHeatingSystems } from '../../hooks/useHeatingSystems';
import { useLightingNorms, calculateRequiredLumens } from '../../hooks/useLightingNorms';
import { loadProjectById } from '../../components/catalog/SaveLoadModals';
import type { CircuitType, Floor, Room } from '../../hooks/useProjectState';
import type { ToolMode } from '../../components/catalog/floorplan/FloorplanToolbar';
import FloorplanToolbar from '../../components/catalog/floorplan/FloorplanToolbar';
import FloorplanCanvas from '../../components/catalog/floorplan/FloorplanCanvas';
import ScaleCalibrator from '../../components/catalog/floorplan/ScaleCalibrator';
import RoomEditor from '../../components/catalog/floorplan/RoomEditor';
import CableEditor from '../../components/catalog/floorplan/CableEditor';
import DistributorEditor from '../../components/catalog/floorplan/DistributorEditor';
import HeatingSection from '../../components/catalog/floorplan/HeatingSection';
import LightingSection from '../../components/catalog/floorplan/LightingSection';
import VentilationSection from '../../components/catalog/floorplan/VentilationSection';
import FvSection from '../../components/fv/FvSection';
import { listAllPins } from '../../components/catalog/floorplan/pinUtils';
import { renderPinIcon } from '../../components/catalog/floorplan/iconLibrary';
import { findRoomAtPoint, polygonAreaM2, polygonCentroid, findClosestWall, closestPointOnSegment, getWallFacingRotation } from '../../components/catalog/floorplan/geometry';
import UsedSchematicPanel from '../../components/editor/UsedSchematicPanel';
import SchematicElementDrawer from '../../components/editor/SchematicElementDrawer';
import type { BathroomSymbol } from '../../components/catalog/floorplan/BathroomDesigner';
import { computeSnap } from '../../components/catalog/floorplan/snapEngine';
import type { SnapGuide } from '../../components/catalog/floorplan/snapEngine';
import DesignWorkflowStepper, { type WorkflowStep } from '../../components/editor/DesignWorkflowStepper';
import WorkflowCtaBanner, { type WorkflowContextStats } from '../../components/editor/WorkflowCtaBanner';
import { useDesignWorkflow } from '../../hooks/useDesignWorkflow';
import { useProductAssignments } from '../../hooks/useProductAssignments';
import { useMountingGroups } from '../../hooks/useMountingGroups';
import type { MountingOrientation, ProjectDesignElement } from '../../types/designElements';
import MountingGroupModal from '../../components/editor/MountingGroupModal';
import MountingGroupEditModal from '../../components/editor/MountingGroupEditModal';
import { createFloor, fetchDesignSnapshot, isNewFormatVersion, onFloors, restoreDesignSnapshot, saveDesignFloors, snapshotContents, toStoredFloors, uploadFloorImage } from '../../lib/projectFloors';
import type { DesignFormat } from '../../lib/projectFloors';
import type { ImportedFloorPage } from '../../lib/floorImport';
import { countByDiscipline, disciplineOf, inkColor } from '../../lib/designDisciplines';
import { DEFAULT_WALL_KIND, mountingHeightOf, nearestWall } from '../../lib/designWalls';
import type { WallKind } from '../../lib/designWalls';
import { useProjectPricing } from '../../hooks/useDesignPricing';
import WallsPanel from '../../components/editor/WallsPanel';
import DesignStandardsModal from '../../components/editor/DesignStandardsModal';
import { printFloorplans } from '../../lib/floorplanPrint';
import { plural } from '../../lib/money';

type ScaleStep = 'idle' | 'point1' | 'point2' | 'input';
type RightTab = 'schematic' | 'used' | 'rooms';
type SaveStatus = 'saved' | 'dirty' | 'saving' | 'error';

/** Stav značky, který se vrací při Zpět a Znovu. */
type ElementState = Pick<ProjectDesignElement,
  'id' | 'project_id' | 'element_type_id' | 'floor_id' | 'room_id' | 'x' | 'y' | 'rotation'
  | 'label' | 'note' | 'circuit_id' | 'mounting_height' | 'quantity' | 'params' | 'sort_order'>;
type ElementPatch = Partial<Omit<ElementState, 'id' | 'project_id'>>;

type UndoAction =
  | { type: 'add' | 'remove'; element: ElementState }
  | { type: 'update'; id: string; before: ElementPatch; after: ElementPatch };

interface ElementDrag {
  id: string;
  x: number;
  y: number;
  startClientX: number;
  startClientY: number;
  moved: boolean;
}

/** Výpočtové a kreslicí nástroje, které nejsou potřeba k osazení značek. */
const SECONDARY_TOOLS: ToolMode[] = ['cable', 'dimension', 'heating', 'lighting', 'ventilation'];
/** Umístění se spouští výběrem značky v paletě, samostatný nástroj nedává smysl. */
const HIDDEN_TOOLS: ToolMode[] = ['place'];
const AUTOSAVE_DELAY_MS = 800;
const DRAG_THRESHOLD_PX = 4;
/** Tloušťka čáry značek na výkresu (v jednotkách kresby 48×48); silnější než v paletě, aby byly čitelné i malé. */
const MARK_STROKE = 2.6;

function elementStateOf(el: ProjectDesignElement): ElementState {
  return {
    id: el.id,
    project_id: el.project_id,
    element_type_id: el.element_type_id,
    floor_id: el.floor_id,
    room_id: el.room_id,
    x: el.x,
    y: el.y,
    rotation: el.rotation,
    label: el.label,
    note: el.note,
    circuit_id: el.circuit_id,
    mounting_height: el.mounting_height,
    quantity: el.quantity,
    params: el.params,
    sort_order: el.sort_order,
  };
}

/** Píše uživatel právě do pole? Pak klávesy R, G a Delete patří textu, ne půdorysu. */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable;
}

function serializeFloors(floors: Floor[]): string {
  return JSON.stringify(toStoredFloors(floors));
}

export default function DesignEditorPage({ mode = 'office' }: { mode?: 'office' | 'site' } = {}) {
  /** Návrh na stavbě: úpravy v realizaci proti schválené verzi (S43). */
  const siteMode = mode === 'site';
  const { id } = useParams<{ id: string }>();
  const { user, profile } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const viewLegacy = searchParams.get('puvodni') === '1';
  const legacyVersionId = viewLegacy ? searchParams.get('verze') : null;
  /** Odkaz „Přejít do návrháře“ z průvodce: prázdný projekt se do průvodce nevrací. */
  const skipWizard = searchParams.get('pruvodce') === 'ne';
  const { setConfig } = useHeader();
  const { toast } = useToast();

  const { products, productColors, loading: catalogLoading } = useCatalogData();
  const project = useProjectState({ persist: false });
  const { materials } = useMaterials();
  const { systems: heatingSystems } = useHeatingSystems();
  const { norms: lightingNorms } = useLightingNorms();

  const { types: elementTypes, getTypeById } = useDesignElementTypes();
  const { colorMap: categoryColorMap } = useCategoryColors();
  const {
    elements: allDesignElements,
    addElement: addDesignElement,
    updateElement: updateDesignElement,
    removeElement: removeDesignElement,
    refetch: refetchDesignElements,
  } = useProjectDesignElements(id, { scope: 'all' });

  // Značky projektu patří buď novému, nebo původnímu návrhu. Rozlišuje je patro,
  // na kterém leží, takže se oba návrhy nikdy nesmíchají.
  const designElements = useMemo(
    () => onFloors(allDesignElements, project.floors),
    [allDesignElements, project.floors],
  );
  const getElementsByFloor = useCallback(
    (floorId: string) => designElements.filter((e) => e.floor_id === floorId),
    [designElements],
  );

  const {
    assignments,
    productKindMap,
    assignProduct,
    resolveForElement,
    refetch: refetchAssignments,
  } = useProductAssignments(id);

  const [quotesCount, setQuotesCount] = useState(0);
  useEffect(() => {
    if (!id) return;
    supabase
      .from('project_quotes')
      .select('id', { count: 'exact', head: true })
      .eq('project_id', id)
      .then(({ count }) => setQuotesCount(count ?? 0));
  }, [id]);

  const workflow = useDesignWorkflow({
    floors: project.floors,
    designElements,
    assignments,
    quotesCount,
    productKindMap,
  });

  const [workflowStep, setWorkflowStep] = useState<WorkflowStep>('design');

  const [placingElementTypeId, setPlacingElementTypeId] = useState<string | null>(null);
  /** Ruční pootočení značky „v ruce" (klávesa R); přičítá se k natočení ke stěně. */
  const [placingRotation, setPlacingRotation] = useState(0);
  const [ghostPos, setGhostPos] = useState<{ x: number; y: number } | null>(null);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [activeElementId, setActiveElementId] = useState<string | null>(null);
  const [draggingElement, setDraggingElement] = useState<ElementDrag | null>(null);
  const [placementDefaults, setPlacementDefaults] = useState<{ circuitId: string | null; mountingHeight: string | null }>({ circuitId: null, mountingHeight: null });
  const [bulkAssignDialog, setBulkAssignDialog] = useState<{ elementIds: string[]; productId: string; alreadyAssigned: string[] } | null>(null);

  const [selectedElementIds, setSelectedElementIds] = useState<Set<string>>(new Set());
  const [showMountingGroupModal, setShowMountingGroupModal] = useState(false);
  const [activeMountingGroupId, setActiveMountingGroupId] = useState<string | null>(null);
  const [editingMountingGroupId, setEditingMountingGroupId] = useState<string | null>(null);
  const [draggingGroup, setDraggingGroup] = useState<{
    id: string;
    startX: number;
    startY: number;
    elementOffsets: Array<{ id: string; offsetX: number; offsetY: number }>;
  } | null>(null);

  const {
    groupsWithSlots: mountingGroups,
    getGroupsByFloor,
    getGroupForElement,
    createGroupFromElements,
    updateGroup: updateMountingGroup,
    updateSlot: updateMountingSlot,
    disbandGroup,
    removeElementFromSlot,
    refetch: refetchMountingGroups,
  } = useMountingGroups(id, { scope: 'all' });

  const designMountingGroups = useMemo(
    () => onFloors(mountingGroups, project.floors),
    [mountingGroups, project.floors],
  );

  const designContextStats = useMemo((): WorkflowContextStats => {
    const elementsWithoutRoom = designElements.filter((el) => !el.room_id).length;
    const elementsInGroupSet = new Set<string>();
    for (const group of designMountingGroups) {
      for (const slot of group.slots) {
        if (slot.element_id) elementsInGroupSet.add(slot.element_id);
      }
    }
    return {
      totalElements: designElements.length,
      elementsWithoutRoom,
      elementsInGroup: elementsInGroupSet.size,
      elementsOutsideGroup: designElements.length - elementsInGroupSet.size,
    };
  }, [designElements, designMountingGroups]);

  const [projectLoaded, setProjectLoaded] = useState(false);
  const projectLoadedRef = useRef(false);
  const [bathroomSymbols, setBathroomSymbols] = useState<BathroomSymbol[]>([]);

  useEffect(() => {
    supabase.from('bathroom_symbols').select('*').order('category').order('sort_order').then(({ data }) => {
      if (data) setBathroomSymbols(data as BathroomSymbol[]);
    });
  }, []);

  // ── Načtení návrhu a průběžné ukládání ──────────────────────────────────────
  const [designFormat, setDesignFormat] = useState<DesignFormat>('new');
  const [hasLegacyDesign, setHasLegacyDesign] = useState(false);
  const [hasNewDesign, setHasNewDesign] = useState(false);
  const [legacyVersionLabel, setLegacyVersionLabel] = useState<string | null>(null);
  /** Původní návrh (piny, obrázek v řádku projektu) se jen zobrazuje. */
  const readOnly = designFormat === 'legacy';

  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');
  const [saveError, setSaveError] = useState<string | null>(null);
  const latestFloorsRef = useRef<Floor[]>(project.floors);
  latestFloorsRef.current = project.floors;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  /** Podoba pater (bez obrázků), která je uložená v databázi. */
  const savedSerializedRef = useRef<string | null>(null);
  /** Patra, která už databáze zná. Na jiné patro se značka umístit nesmí. */
  const savedFloorIdsRef = useRef<Set<string>>(new Set());
  const saveChainRef = useRef<Promise<boolean> | null>(null);
  /** Po importu podkladu se ukládá hned, bez čekání na další změny. */
  const flushNextRef = useRef(false);

  const loadKey = `${id ?? ''}|${viewLegacy ? 'puvodni' : 'novy'}|${legacyVersionId ?? ''}`;
  const loadedKeyRef = useRef<string | null>(null);
  const { loadState } = project;

  const loadDesign = useCallback(async () => {
    if (!id) return;
    projectLoadedRef.current = false;
    setProjectLoaded(false);
    const result = await loadProjectById(id, { legacy: viewLegacy });
    if (result && result.format === 'new' && !result.persisted && !viewLegacy && !skipWizard && !siteMode) {
      // Projekt bez návrhu začíná průvodcem (podklad, měřítko, zadání, místnosti).
      navigate(`/projekty/${id}/navrh/pruvodce`, { replace: true });
      return;
    }
    if (result) {
      let floorsOrFp = result.floorsOrFp;
      let selectedState = result.selected;
      let versionLabel: string | null = null;
      if (result.format === 'legacy' && legacyVersionId) {
        // Starší verze původního návrhu se jen zobrazí; do projektu se nezapisuje.
        const { data: version } = await supabase
          .from('design_versions')
          .select('version_number, label, selection_data, floorplan_data')
          .eq('id', legacyVersionId)
          .eq('project_id', id)
          .maybeSingle();
        if (version && Array.isArray(version.floorplan_data) && !isNewFormatVersion(version.selection_data)) {
          floorsOrFp = version.floorplan_data as Floor[];
          selectedState = (version.selection_data ?? {}) as typeof result.selected;
          versionLabel = `V${version.version_number}${version.label ? `: ${version.label}` : ''}`;
        }
      }
      loadState(selectedState, result.meta, floorsOrFp);
      setDesignFormat(result.format);
      setHasLegacyDesign(result.hasLegacy);
      setHasNewDesign(result.hasNew);
      setLegacyVersionLabel(versionLabel);
      if (result.format === 'new' && Array.isArray(floorsOrFp)) {
        // Výchozí prázdné patro nového projektu se při pouhém otevření nezapisuje;
        // uloží se až s první změnou.
        savedSerializedRef.current = serializeFloors(floorsOrFp);
        savedFloorIdsRef.current = new Set(result.persisted ? floorsOrFp.map((f) => f.id) : []);
      } else {
        savedSerializedRef.current = null;
        savedFloorIdsRef.current = new Set();
      }
      setSaveStatus('saved');
      setSaveError(null);
    }
    setProjectLoaded(true);
    projectLoadedRef.current = true;
  }, [id, viewLegacy, legacyVersionId, loadState, skipWizard, navigate, siteMode]);

  useEffect(() => {
    if (!id || loadedKeyRef.current === loadKey) return;
    loadedKeyRef.current = loadKey;
    void loadDesign();
  }, [id, loadKey, loadDesign]);

  const persistFloors = useCallback(async (): Promise<boolean> => {
    if (!id || readOnlyRef.current || !projectLoadedRef.current) return true;
    for (;;) {
      const floorsNow = latestFloorsRef.current;
      const serialized = serializeFloors(floorsNow);
      const allKnown = floorsNow.every((f) => savedFloorIdsRef.current.has(f.id));
      if (serialized === savedSerializedRef.current && allKnown) {
        setSaveStatus('saved');
        return true;
      }
      setSaveStatus('saving');
      const { error } = await saveDesignFloors(id, floorsNow);
      if (error) {
        setSaveStatus('error');
        setSaveError(error);
        return false;
      }
      savedSerializedRef.current = serialized;
      savedFloorIdsRef.current = new Set(floorsNow.map((f) => f.id));
      setSaveError(null);
    }
  }, [id]);

  /** Uloží patra hned. Volání se řadí za sebe, takže dvě uložení neběží souběžně. */
  const saveNow = useCallback((): Promise<boolean> => {
    const previous = saveChainRef.current ?? Promise.resolve(true);
    const run = previous.then(persistFloors, persistFloors);
    saveChainRef.current = run;
    void run.finally(() => {
      if (saveChainRef.current === run) saveChainRef.current = null;
    });
    return run;
  }, [persistFloors]);

  useEffect(() => {
    if (!projectLoaded || readOnly || !id) return;
    const floorsNow = project.floors;
    if (serializeFloors(floorsNow) === savedSerializedRef.current) return;
    // Přidané nebo smazané patro a nový podklad se ukládají hned, aby značka
    // nikdy neodkazovala na patro, které databáze nezná. Ostatní změny počkají.
    const structural = floorsNow.length !== savedFloorIdsRef.current.size
      || floorsNow.some((f) => !savedFloorIdsRef.current.has(f.id));
    if (structural || flushNextRef.current) {
      flushNextRef.current = false;
      void saveNow();
      return;
    }
    setSaveStatus((prev) => (prev === 'saving' ? prev : 'dirty'));
    const timer = setTimeout(() => { void saveNow(); }, AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [project.floors, projectLoaded, readOnly, id, saveNow]);

  // Odchod ze stránky uprostřed čekání na uložení: uložit hned.
  const saveNowRef = useRef(saveNow);
  saveNowRef.current = saveNow;
  useEffect(() => () => { void saveNowRef.current(); }, []);

  useEffect(() => {
    if (saveStatus === 'saved') return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
      return '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [saveStatus]);

  useEffect(() => {
    if (saveError) toast(saveError, 'error');
  }, [saveError, toast]);

  useEffect(() => {
    setConfig({
      breadcrumbs: [
        { label: 'Projekty', href: '/projekty' },
        { label: project.meta.project || '...', href: id ? `/projekty/${id}` : undefined },
        { label: siteMode ? 'Návrh na stavbě' : 'Návrh' },
      ],
      fullBleed: true,
      hideHeader: true,
      hideSidebar: siteMode,
    });
    return () => {
      setConfig({ breadcrumbs: [], fullBleed: false, hideHeader: false, hideSidebar: false });
    };
  }, [setConfig, project.meta.project, id, siteMode]);

  const [activeFloorId, setActiveFloorId] = useState(project.floors[0]?.id ?? '');
  const [editingFloorId, setEditingFloorId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [toolMode, setToolMode] = useState<ToolMode>('pointer');
  const [scaleStep, setScaleStep] = useState<ScaleStep>('idle');
  const [scaleTempPoints, setScaleTempPoints] = useState<{ x: number; y: number }[]>([]);
  const [roomDrawingPoints, setRoomDrawingPoints] = useState<{ x: number; y: number }[]>([]);
  const [isDrawingRoom, setIsDrawingRoom] = useState(false);
  const [activeCircuitId, setActiveCircuitId] = useState<string | null>(null);
  const [isDrawingCable, setIsDrawingCable] = useState(false);
  const [cableDrawingPoints, setCableDrawingPoints] = useState<{ x: number; y: number }[]>([]);
  const [activeMaterialName, setActiveMaterialName] = useState<string>('');
  const [showGrid, setShowGrid] = useState(false);
  const [dimTempPoints, setDimTempPoints] = useState<{ x: number; y: number }[]>([]);
  /** Materiál právě kreslené stěny; null = nástroj Stěny nekreslí. */
  const [wallDrawingKind, setWallDrawingKind] = useState<WallKind | null>(null);
  const [wallDrawingPoints, setWallDrawingPoints] = useState<{ x: number; y: number }[]>([]);
  const [activeWallId, setActiveWallId] = useState<string | null>(null);
  const [showStandards, setShowStandards] = useState(false);
  /** Standardy projektu: výšky osazení a materiál nenakreslených stěn. */
  const projectPricing = useProjectPricing(id);
  const standardHeights = projectPricing.pricing.heights;
  const defaultWallKind = projectPricing.pricing.wallKind ?? DEFAULT_WALL_KIND;
  const [isPlacingDistributor, setIsPlacingDistributor] = useState(false);
  const [showHeatingPipes, setShowHeatingPipes] = useState(true);
  const { pinSize, setPinSize, schematicSymbolScale, setSchematicSymbolScale } = project;
  const [zoom, setZoom] = useState(1);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [undoStack, setUndoStack] = useState<UndoAction[]>([]);
  const [redoStack, setRedoStack] = useState<UndoAction[]>([]);
  const undoBusyRef = useRef(false);
  const [rightTab, setRightTab] = useState<RightTab>('schematic');
  const [importOpen, setImportOpen] = useState(false);
  const [importFiles, setImportFiles] = useState<File[] | undefined>(undefined);
  const [dropActive, setDropActive] = useState(false);
  const [versionBusy, setVersionBusy] = useState(false);

  const handleStartPlacingElement = useCallback((typeId: string) => {
    if (typeId !== placingElementTypeId) {
      setPlacementDefaults({ circuitId: null, mountingHeight: null });
      setPlacingRotation(0);
    }
    setPlacingElementTypeId(typeId);
    setToolMode('place');
    setActiveElementId(null);
    setSelectedElementIds(new Set());
    setMobileSidebarOpen(false);
  }, [placingElementTypeId]);

  const handleElementSelect = useCallback((elementId: string, shiftKey: boolean) => {
    if (shiftKey) {
      setSelectedElementIds((prev) => {
        const next = new Set(prev);
        if (next.has(elementId)) {
          next.delete(elementId);
        } else {
          next.add(elementId);
        }
        return next;
      });
    } else {
      setSelectedElementIds(new Set());
      setActiveElementId(elementId);
    }
  }, []);

  const currentFloorGroups = useMemo(() => {
    if (!activeFloorId) return [];
    return getGroupsByFloor(activeFloorId);
  }, [activeFloorId, getGroupsByFloor]);

  const currentFloorElements = useMemo(() => {
    if (!activeFloorId) return [];
    return getElementsByFloor(activeFloorId);
  }, [activeFloorId, getElementsByFloor]);

  const handleCreateMountingGroup = useCallback(
    async (params: { orientation: MountingOrientation; label?: string }) => {
      if (!activeFloorId || selectedElementIds.size < 2) return;

      const selectedElements = currentFloorElements.filter((el) => selectedElementIds.has(el.id));
      if (selectedElements.length < 2) return;

      const avgX = selectedElements.reduce((sum, el) => sum + el.x, 0) / selectedElements.length;
      const avgY = selectedElements.reduce((sum, el) => sum + el.y, 0) / selectedElements.length;
      const roomId = selectedElements[0]?.room_id ?? undefined;

      const result = await createGroupFromElements({
        elementIds: Array.from(selectedElementIds),
        floorId: activeFloorId,
        roomId,
        x: avgX,
        y: avgY,
        orientation: params.orientation,
        label: params.label,
      });

      if (result.error) {
        toast(`Chyba: ${result.error}`);
      } else {
        toast('Vícenásobný rámeček vytvořen');
        setSelectedElementIds(new Set());
        setShowMountingGroupModal(false);
      }
    },
    [activeFloorId, selectedElementIds, currentFloorElements, createGroupFromElements, toast]
  );

  const handleDisbandGroup = useCallback(
    async (groupId: string) => {
      const result = await disbandGroup(groupId);
      if (result.error) {
        toast(`Chyba: ${result.error}`);
      } else {
        toast('Rámeček byl zrušen');
        setActiveMountingGroupId(null);
      }
    },
    [disbandGroup, toast]
  );
  const [roomsExpanded, setRoomsExpanded] = useState(false);
  const [visibleLayers, setVisibleLayers] = useState<Record<CircuitType, boolean>>({
    electric: true, water: true, heating: true, recuperation: true,
  });
  const [hiddenCircuitIds, setHiddenCircuitIds] = useState<Set<string>>(new Set());
  const [doorWidthM, setDoorWidthM] = useState(0.8);
  const [isPlacingDoor, setIsPlacingDoor] = useState(false);
  const [draggingDoor, setDraggingDoor] = useState<{ roomId: string; doorId: string; x: number; y: number } | null>(null);
  const [draggingLabel, setDraggingLabel] = useState<{ roomId: string; startX: number; startY: number; origOffX: number; origOffY: number } | null>(null);
  const [showFvDesigner, setShowFvDesigner] = useState(false);
  const [versionDrawerOpen, setVersionDrawerOpen] = useState(false);
  // Obsah verzí (snímky návrhu) se stáhne až s otevřením historie; do té doby stačí jejich seznam.
  const { versions, loading: versionsLoading, createVersion } = useDesignVersions(id, { details: versionDrawerOpen });

  const imgRef = useRef<HTMLImageElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [canvasAspectRatio, setCanvasAspectRatio] = useState(1);
  const [baseImageSize, setBaseImageSize] = useState<{ w: number; h: number } | null>(null);
  const [snappedMousePos, setSnappedMousePos] = useState<{ x: number; y: number } | null>(null);
  const [snapGuides, setSnapGuides] = useState<SnapGuide[]>([]);

  const { selected, floors } = project;
  const activeFloor = floors.find((f) => f.id === activeFloorId) ?? floors[0];

  // ── Návrh na stavbě ─────────────────────────────────────────────────────────
  const siteCurrentElements = useMemo<SiteElementLike[]>(
    () => (siteMode ? designElements.map((el) => ({
      id: el.id, element_type_id: el.element_type_id, floor_id: el.floor_id, x: el.x, y: el.y,
      quantity: el.quantity, rotation: el.rotation, params: el.params, circuit_id: el.circuit_id,
      mounting_height: el.mounting_height, label: el.label,
    })) : []),
    [siteMode, designElements],
  );
  const site = useSiteDesign(id, siteMode && projectLoaded && designFormat === 'new', siteCurrentElements);
  const [siteNoteMode, setSiteNoteMode] = useState(false);
  const [activeSiteNoteId, setActiveSiteNoteId] = useState<string | null>(null);
  const [siteSaveResult, setSiteSaveResult] = useState<SiteSaveResult | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const siteNotes = useMemo(() => parseSiteNotes(activeFloor?.siteNotes), [activeFloor?.siteNotes]);
  const allSiteNotesCount = useMemo(() => floors.reduce((n, f) => n + parseSiteNotes(f.siteNotes).length, 0), [floors]);
  const activeSiteNote = siteNotes.find((n) => n.id === activeSiteNoteId) ?? null;

  const setFloorSiteNotes = useCallback((floorId: string, update: (notes: SiteNote[]) => SiteNote[]) => {
    project.setFloors((prev) => prev.map((f) => (f.id === floorId ? { ...f, siteNotes: update(parseSiteNotes(f.siteNotes)) } : f)));
  }, [project]);

  useEffect(() => {
    const onChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const canFullscreen = siteMode && typeof document !== 'undefined' && !!document.documentElement.requestFullscreen;
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => undefined);
  };

  /** V kanceláři: poslední verze ze stavby, aby bylo vidět, že se návrh upravuje v realizaci. */
  const [officeSiteNotice, setOfficeSiteNotice] = useState<string | null>(null);
  useEffect(() => {
    if (siteMode || !id) return;
    let alive = true;
    supabase
      .from('design_versions')
      .select('label, created_at')
      .eq('project_id', id)
      .eq('kind', 'site')
      .order('created_at', { ascending: false })
      .limit(1)
      .then(({ data, error }) => {
        // Bez migrace S43 sloupec kind chybí; upozornění se pak prostě neukáže.
        if (!alive || error) return;
        const last = (data ?? [])[0] as { label: string; created_at: string } | undefined;
        setOfficeSiteNotice(last ? `${last.label}, uloženo ${new Date(last.created_at).toLocaleString('cs-CZ')}` : null);
      });
    return () => { alive = false; };
  }, [siteMode, id]);

  // Dva prsty zvětšují výkres (tablet, telefon).
  usePinchZoom(scrollContainerRef, zoom, setZoom);

  useEffect(() => {
    if (activeFloor && activeFloor.id !== activeFloorId) {
      setActiveFloorId(activeFloor.id);
    }
  }, [activeFloor, activeFloorId]);

  useEffect(() => {
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth && img.naturalHeight) {
      setCanvasAspectRatio(img.naturalWidth / img.naturalHeight);
    }
  }, [activeFloor?.floorplanImg]);

  useEffect(() => {
    if (canvasAspectRatio === 1) return;
    if (!activeFloor?.scale) return;
    if (activeFloor.scale.aspectRatio) return;
    project.setFloorScale(activeFloor.id, { ...activeFloor.scale, aspectRatio: canvasAspectRatio });
  }, [canvasAspectRatio, activeFloor?.id]);

  // ── Zpět a Znovu pro značky ─────────────────────────────────────────────────
  const pushUndo = (action: UndoAction) => {
    if (action.type === 'update' && JSON.stringify(action.before) === JSON.stringify(action.after)) return;
    setUndoStack((prev) => [...prev.slice(-49), action]);
    setRedoStack([]);
  };

  const applyUndoAction = async (action: UndoAction, direction: 'undo' | 'redo'): Promise<boolean> => {
    if (action.type === 'update') {
      const res = await updateDesignElement(action.id, direction === 'undo' ? action.before : action.after);
      return !res.error;
    }
    // Značka se vrací se stejným id, takže na ni dál platí přiřazení produktu.
    const shouldExist = (action.type === 'add') === (direction === 'redo');
    const res = shouldExist ? await addDesignElement(action.element) : await removeDesignElement(action.element.id);
    return !res.error;
  };

  const handleUndo = async () => {
    if (readOnly || undoBusyRef.current || undoStack.length === 0) return;
    undoBusyRef.current = true;
    const action = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    const ok = await applyUndoAction(action, 'undo');
    if (ok) setRedoStack((prev) => [...prev, action]);
    else toast('Krok zpět se nepodařilo provést.', 'error');
    undoBusyRef.current = false;
  };

  const handleRedo = async () => {
    if (readOnly || undoBusyRef.current || redoStack.length === 0) return;
    undoBusyRef.current = true;
    const action = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    const ok = await applyUndoAction(action, 'redo');
    if (ok) setUndoStack((prev) => [...prev, action]);
    else toast('Krok znovu se nepodařilo provést.', 'error');
    undoBusyRef.current = false;
  };

  const stopPlacing = () => {
    setPlacingElementTypeId(null);
    setPlacingRotation(0);
    setGhostPos(null);
    setSnapGuides([]);
    setPlacementDefaults({ circuitId: null, mountingHeight: null });
    setToolMode('pointer');
  };

  const rotateElements = async (ids: string[]) => {
    for (const elId of ids) {
      const el = designElements.find((item) => item.id === elId);
      if (!el) continue;
      const rotation = ((el.rotation || 0) + 90) % 360;
      const res = await updateDesignElement(el.id, { rotation });
      if (res.error) { toast(`Značku se nepodařilo otočit: ${res.error}`, 'error'); return; }
      pushUndo({ type: 'update', id: el.id, before: { rotation: el.rotation || 0 }, after: { rotation } });
    }
  };

  const deleteElements = async (ids: string[]) => {
    for (const elId of ids) {
      const el = designElements.find((item) => item.id === elId);
      if (!el) continue;
      const res = await removeDesignElement(el.id);
      if (res.error) { toast(`Značku se nepodařilo smazat: ${res.error}`, 'error'); return; }
      pushUndo({ type: 'remove', element: elementStateOf(el) });
    }
    setActiveElementId((prev) => (prev && ids.includes(prev) ? null : prev));
    setSelectedElementIds((prev) => {
      if (!ids.some((elId) => prev.has(elId))) return prev;
      const next = new Set(prev);
      for (const elId of ids) next.delete(elId);
      return next;
    });
  };

  const updateElementWithUndo = async (el: ProjectDesignElement, updates: Partial<ProjectDesignElement>) => {
    const { id: _id, project_id: _project, org_id: _org, created_at: _created, updated_at: _updated, element_type: _type, ...patch } = updates;
    const before: Record<string, unknown> = {};
    for (const key of Object.keys(patch)) before[key] = (el as unknown as Record<string, unknown>)[key];
    const res = await updateDesignElement(el.id, patch);
    if (res.error) { toast(`Změnu se nepodařilo uložit: ${res.error}`, 'error'); return; }
    pushUndo({ type: 'update', id: el.id, before: before as ElementPatch, after: patch as ElementPatch });
  };

  // Obsluha kláves čte vždy aktuální stav, proto je v ref a posluchač se váže jen jednou.
  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyHandlerRef.current = (e: KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    if (toolMode === 'wall' && !readOnly && !isTypingTarget(e.target)) {
      if (e.key === 'Escape' && wallDrawingKind) {
        // První Esc zahodí rozkreslenou stěnu, druhý ukončí kreslení.
        if (wallDrawingPoints.length > 0) setWallDrawingPoints([]); else setWallDrawingKind(null);
        return;
      }
      if (e.key === 'Enter' && wallDrawingKind) { e.preventDefault(); handleFinishWall(); return; }
      if ((e.key === 'Delete' || e.key === 'Backspace') && activeWallId && !wallDrawingKind && activeFloor) {
        e.preventDefault();
        project.removeWall(activeFloor.id, activeWallId);
        setActiveWallId(null);
        return;
      }
    }
    if (e.key === 'Escape') {
      if (placingElementTypeId) stopPlacing();
      if (activeElementId) setActiveElementId(null);
      if (selectedElementIds.size > 0) setSelectedElementIds(new Set());
      return;
    }
    if (mod && (e.key === '=' || e.key === '+')) {
      e.preventDefault();
      setZoom((z) => Math.min(4, +(z * 1.25).toFixed(2)));
      return;
    }
    if (mod && e.key === '-') {
      e.preventDefault();
      setZoom((z) => Math.max(0.25, +(z / 1.25).toFixed(2)));
      return;
    }
    if (mod && e.key === '0') {
      e.preventDefault();
      setZoom(1);
      return;
    }
    if (readOnly || isTypingTarget(e.target)) return;

    const key = e.key.toLowerCase();
    if (mod && key === 'z' && !e.shiftKey) { e.preventDefault(); void handleUndo(); return; }
    if (mod && (key === 'y' || (e.shiftKey && key === 'z'))) { e.preventDefault(); void handleRedo(); return; }
    if (mod || e.altKey) return;

    if (key === 'g') {
      if (selectedElementIds.size >= 2) { e.preventDefault(); setShowMountingGroupModal(true); }
      return;
    }
    const targetIds = selectedElementIds.size > 0 ? Array.from(selectedElementIds) : activeElementId ? [activeElementId] : [];
    if (key === 'r') {
      if (placingElementTypeId) { e.preventDefault(); setPlacingRotation((r) => (r + 90) % 360); }
      else if (targetIds.length > 0) { e.preventDefault(); void rotateElements(targetIds); }
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && targetIds.length > 0) {
      e.preventDefault();
      void deleteElements(targetIds);
    }
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => keyHandlerRef.current(e);
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const handleWheel = useCallback((e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const container = scrollContainerRef.current;
      if (!container) return;

      const oldZoom = zoom;
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      const newZoom = Math.min(4, Math.max(0.25, +(oldZoom * factor).toFixed(2)));

      const rect = container.getBoundingClientRect();
      const mouseX = e.clientX - rect.left + container.scrollLeft;
      const mouseY = e.clientY - rect.top + container.scrollTop;
      const ratio = newZoom / oldZoom;

      setZoom(newZoom);
      requestAnimationFrame(() => {
        container.scrollLeft = mouseX * ratio - (e.clientX - rect.left);
        container.scrollTop = mouseY * ratio - (e.clientY - rect.top);
      });
    }
  }, [zoom]);

  const allFloorPins = listAllPins(selected, products, activeFloor?.id);
  const rooms = activeFloor?.rooms ?? [];

  const roomLighting = useMemo(() => {
    const result: Record<string, { required: number; current: number; deficit: number }> = {};
    if (!activeFloor?.scale) return result;
    for (const room of rooms) {
      if (!room.requiredLux || room.requiredLux <= 0) continue;
      const areaM2 = polygonAreaM2(room.points, activeFloor.scale);
      const totalRequired = calculateRequiredLumens(room.requiredLux, areaM2);
      let currentLumens = 0;
      for (const pin of allFloorPins) {
        if (pin.placement.room === room.id && pin.product.lumens > 0) {
          currentLumens += pin.product.lumens;
        }
      }
      result[room.id] = { required: totalRequired, current: currentLumens, deficit: totalRequired - currentLumens };
    }
    return result;
  }, [activeFloor?.scale, rooms, allFloorPins]);

  const roomLightingData = useMemo(() => {
    const result: Record<string, { currentLumens: number; lightsInRoom: { productName: string; lumens: number; count: number }[] }> = {};
    for (const room of rooms) {
      const lightMap = new Map<string, { productName: string; lumens: number; count: number }>();
      let total = 0;
      for (const pin of allFloorPins) {
        if (pin.placement.room === room.id && pin.product.lumens > 0) {
          total += pin.product.lumens;
          const existing = lightMap.get(pin.product.id);
          if (existing) existing.count++;
          else lightMap.set(pin.product.id, { productName: pin.product.name, lumens: pin.product.lumens, count: 1 });
        }
      }
      if (total > 0 || room.requiredLux) {
        result[room.id] = { currentLumens: total, lightsInRoom: Array.from(lightMap.values()) };
      }
    }
    return result;
  }, [rooms, allFloorPins]);

  const floorPins = allFloorPins.filter((pin) => {
    const trade = (pin.product.trade || 'electric') as CircuitType;
    return visibleLayers[trade];
  });
  const cables = activeFloor?.cables ?? [];
  const circuits = activeFloor?.circuits ?? [];
  const dimensions = activeFloor?.dimensions ?? [];
  const walls = activeFloor?.walls ?? [];

  const floorplanObjects = activeFloor?.objects ?? [];

  const visibleFloorObjects = useMemo(() => {
    if (!activeFloor) return [];
    return floorplanObjects.filter(o => {
      const prod = products.find(p => p.id === o.productId);
      const trade = (prod?.trade || 'electric') as CircuitType;
      return visibleLayers[trade];
    });
  }, [floorplanObjects, activeFloor, products, visibleLayers]);

  const getClickCoords = (e: React.MouseEvent<HTMLElement>): { x: number; y: number } | null => {
    const img = imgRef.current;
    if (!img) return null;
    const rect = img.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLImageElement>) => {
    if (!activeFloor?.floorplanImg || readOnly) return;
    const pt = getClickCoords(e);
    if (!pt) return;

    if (siteMode && siteNoteMode) {
      const note = newSiteNote(pt.x, pt.y, profile?.display_name || undefined);
      setFloorSiteNotes(activeFloor.id, (notes) => [...notes, note]);
      setActiveSiteNoteId(note.id);
      setSiteNoteMode(false);
      return;
    }

    if (toolMode === 'scale') {
      if (scaleStep === 'point1') { setScaleTempPoints([pt]); setScaleStep('point2'); }
      else if (scaleStep === 'point2') { setScaleTempPoints((prev) => [...prev, pt]); setScaleStep('input'); }
      return;
    }
    if (toolMode === 'room' && isPlacingDistributor && activeFloor) {
      project.addDistributor(activeFloor.id, { id: crypto.randomUUID(), x: pt.x, y: pt.y, name: `Rozdělovač ${(activeFloor.distributors ?? []).length + 1}` });
      setIsPlacingDistributor(false);
      return;
    }
    if (toolMode === 'room' && isDrawingRoom) { const s = snappedMousePos ?? pt; setRoomDrawingPoints((prev) => [...prev, s]); return; }
    if (toolMode === 'cable' && isDrawingCable) { const s = snappedMousePos ?? pt; setCableDrawingPoints((prev) => [...prev, s]); return; }
    if (toolMode === 'wall') {
      if (wallDrawingKind) {
        const next = snappedMousePos ?? pt;
        const last = wallDrawingPoints[wallDrawingPoints.length - 1];
        // Druhé klepnutí na stejné místo (dvojklik) stěnu dokončí.
        if (last && Math.hypot(next.x - last.x, (next.y - last.y) / canvasAspectRatio) < 0.004) handleFinishWall();
        else setWallDrawingPoints((prev) => [...prev, next]);
      } else {
        setActiveWallId(nearestWall(walls, pt, canvasAspectRatio, 0.012)?.wall.id ?? null);
      }
      return;
    }
    if (toolMode === 'dimension') {
      if (dimTempPoints.length === 0) setDimTempPoints([pt]);
      else if (dimTempPoints.length === 1 && activeFloor) {
        project.addDimension(activeFloor.id, { id: crypto.randomUUID(), p1: dimTempPoints[0], p2: pt });
        setDimTempPoints([]);
      }
      return;
    }
    if (toolMode === 'room' && isPlacingDoor && activeFloor && rooms.length > 0) {
      const hit = findClosestWall(pt, rooms);
      if (hit) {
        project.addRoomDoor(activeFloor.id, hit.roomId, {
          id: crypto.randomUUID(),
          wallIndex: hit.wallIndex,
          position: hit.position,
          widthM: doorWidthM,
        });
      }
      return;
    }

    if (toolMode === 'place' && placingElementTypeId) {
      const target = snapEnabled && ghostPos ? ghostPos : pt;
      void handlePlaceSchematicElement(target.x, target.y);
      return;
    }

    setActiveElementId(null);
    setSelectedElementIds((prev) => (prev.size > 0 ? new Set() : prev));
    setActiveMountingGroupId(null);
  };

  const handleElementPointerDown = (e: React.PointerEvent, el: ProjectDesignElement) => {
    if (readOnly || toolMode !== 'pointer' || e.button !== 0 || e.shiftKey) return;
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDraggingElement({ id: el.id, x: el.x, y: el.y, startClientX: e.clientX, startClientY: e.clientY, moved: false });
    setActiveElementId(el.id);
  };

  const handleElementPointerMove = (e: React.PointerEvent) => {
    if (!draggingElement) return;
    const img = imgRef.current;
    if (!img) return;
    // Drobný pohyb ruky při kliknutí ještě není přesun.
    if (!draggingElement.moved
      && Math.hypot(e.clientX - draggingElement.startClientX, e.clientY - draggingElement.startClientY) < DRAG_THRESHOLD_PX) return;
    const rect = img.getBoundingClientRect();
    let next = {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
    if (snapEnabled) {
      const snap = computeSnap(next, {
        wallThreshold: 0.025,
        alignThreshold: 0.01,
        rooms,
        otherPins: currentFloorElements.filter((el) => el.id !== draggingElement.id).map((el) => ({ x: el.x, y: el.y })),
        lightMode: false,
        scale: activeFloor?.scale,
      });
      next = snap.snapped;
      setSnapGuides(snap.guides);
    }
    setDraggingElement((prev) => (prev ? { ...prev, x: next.x, y: next.y, moved: true } : null));
  };

  const handleElementPointerUp = async () => {
    const drag = draggingElement;
    if (!drag) return;
    // Pouhý klik značku jen vybere; do databáze se zapisuje až skutečný přesun.
    if (!drag.moved) { setDraggingElement(null); return; }
    const el = designElements.find((item) => item.id === drag.id);
    if (el) {
      const point = { x: drag.x, y: drag.y };
      const wall = snapEnabled ? getWallFacingRotation(point, rooms, canvasAspectRatio) : null;
      const before: ElementPatch = { x: el.x, y: el.y, room_id: el.room_id, rotation: el.rotation || 0 };
      const after: ElementPatch = { x: drag.x, y: drag.y, room_id: findRoomAtPoint(point, rooms) ?? null, rotation: wall ?? (el.rotation || 0) };
      const res = await updateDesignElement(drag.id, after);
      if (res.error) toast(`Značku se nepodařilo přesunout: ${res.error}`, 'error');
      else pushUndo({ type: 'update', id: drag.id, before, after });
    }
    setDraggingElement(null);
    setSnapGuides([]);
  };

  const handleDoorPointerDown = (e: React.PointerEvent, roomId: string, doorId: string, x: number, y: number) => {
    if (readOnly || (toolMode !== 'pointer' && toolMode !== 'room')) return;
    e.preventDefault(); e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setDraggingDoor({ roomId, doorId, x, y });
  };

  const handleDoorPointerMove = (e: React.PointerEvent) => {
    if (!draggingDoor) return;
    const img = imgRef.current;
    if (!img) return;
    const rect = img.getBoundingClientRect();
    setDraggingDoor((prev) => prev ? {
      ...prev,
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    } : null);
  };

  const handleDoorPointerUp = () => {
    if (!draggingDoor || !activeFloor) { setDraggingDoor(null); return; }
    const room = rooms.find((r) => r.id === draggingDoor.roomId);
    if (!room) { setDraggingDoor(null); return; }
    const pt = { x: draggingDoor.x, y: draggingDoor.y };
    let bestWall = 0;
    let bestT = 0.5;
    let bestDist = Infinity;
    for (let i = 0; i < room.points.length; i++) {
      const a = room.points[i];
      const b = room.points[(i + 1) % room.points.length];
      const r = closestPointOnSegment(pt, a, b);
      if (r.dist < bestDist) { bestDist = r.dist; bestWall = i; bestT = r.t; }
    }
    project.updateRoomDoor(activeFloor.id, draggingDoor.roomId, draggingDoor.doorId, { wallIndex: bestWall, position: bestT });
    setDraggingDoor(null);
  };

  const handleLabelPointerDown = (e: React.PointerEvent, room: Room) => {
    if (readOnly || toolMode !== 'pointer') return;
    e.preventDefault(); e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const img = imgRef.current;
    if (!img) return;
    const rect = img.getBoundingClientRect();
    const sx = (e.clientX - rect.left) / rect.width;
    const sy = (e.clientY - rect.top) / rect.height;
    setDraggingLabel({ roomId: room.id, startX: sx, startY: sy, origOffX: room.labelOffsetX ?? 0, origOffY: room.labelOffsetY ?? 0 });
  };

  const handleLabelPointerMove = (e: React.PointerEvent) => {
    if (!draggingLabel) return;
    const img = imgRef.current;
    if (!img) return;
    const rect = img.getBoundingClientRect();
    const cx = (e.clientX - rect.left) / rect.width;
    const cy = (e.clientY - rect.top) / rect.height;
    setDraggingLabel((prev) => prev ? { ...prev, origOffX: prev.origOffX + (cx - prev.startX), origOffY: prev.origOffY + (cy - prev.startY), startX: cx, startY: cy } : null);
  };

  const handleLabelPointerUp = () => {
    if (!draggingLabel || !activeFloor) { setDraggingLabel(null); return; }
    project.updateRoomLabel(activeFloor.id, draggingLabel.roomId, { labelOffsetX: draggingLabel.origOffX, labelOffsetY: draggingLabel.origOffY });
    setDraggingLabel(null);
  };

  const handleToolModeChange = (mode: ToolMode | 'fv') => {
    if (readOnly) return;
    if (mode === 'fv') {
      setShowFvDesigner(true);
      return;
    }
    setToolMode(mode);
    setScaleStep('idle'); setScaleTempPoints([]);
    setIsDrawingRoom(false); setRoomDrawingPoints([]);
    setIsPlacingDistributor(false);
    setIsPlacingDoor(false);
    setIsDrawingCable(false); setCableDrawingPoints([]);
    setDimTempPoints([]);
    setWallDrawingKind(null); setWallDrawingPoints([]); setActiveWallId(null);
    if (mode !== 'place') {
      setPlacingElementTypeId(null);
      setPlacingRotation(0);
      setGhostPos(null);
    }
  };

  const handleStartScale = () => { setToolMode('scale'); setScaleStep('point1'); setScaleTempPoints([]); };
  const handleSetScaleDistance = (meters: number) => {
    if (scaleTempPoints.length >= 2 && activeFloor) {
      const ar = imgRef.current ? imgRef.current.naturalWidth / imgRef.current.naturalHeight : canvasAspectRatio;
      project.setFloorScale(activeFloor.id, { p1: scaleTempPoints[0], p2: scaleTempPoints[1], realDistanceM: meters, aspectRatio: ar });
    }
    setScaleStep('idle'); setScaleTempPoints([]); setToolMode('pointer');
  };
  const handleClearScale = () => { if (activeFloor) project.setFloorScale(activeFloor.id, undefined); };
  const handleCancelScale = () => { setScaleStep('idle'); setScaleTempPoints([]); setToolMode('pointer'); };

  const SNAP_STEP_DEG = 15;

  const snapToAngle = useCallback((from: { x: number; y: number }, to: { x: number; y: number }): { x: number; y: number } => {
    const ar = canvasAspectRatio;
    const dx = to.x - from.x;
    const dy = (to.y - from.y) / ar;
    if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return to;
    const dist = Math.sqrt(dx * dx + dy * dy);
    const rawAngleDeg = Math.atan2(dy, dx) * (180 / Math.PI);
    const snapped = Math.round(rawAngleDeg / SNAP_STEP_DEG) * SNAP_STEP_DEG;
    const rad = snapped * (Math.PI / 180);
    return {
      x: from.x + dist * Math.cos(rad),
      y: from.y + dist * Math.sin(rad) * ar,
    };
  }, [canvasAspectRatio]);

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLImageElement>) => {
    const img = imgRef.current;
    if (!img || readOnly) return;
    const rect = img.getBoundingClientRect();
    const raw = {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };

    if (toolMode === 'place' && placingElementTypeId) {
      if (snapEnabled) {
        const snap = computeSnap(raw, {
          wallThreshold: 0.025,
          alignThreshold: 0.01,
          rooms,
          otherPins: currentFloorElements.map((el) => ({ x: el.x, y: el.y })),
          lightMode: false,
          scale: activeFloor?.scale,
        });
        setSnapGuides(snap.guides);
        setGhostPos(snap.snapped);
      } else {
        setSnapGuides([]);
        setGhostPos(raw);
      }
      return;
    }

    const isDrawingWall = toolMode === 'wall' && wallDrawingKind !== null;
    if (!isDrawingCable && !isDrawingRoom && !isDrawingWall) { setSnappedMousePos(null); setSnapGuides([]); return; }

    const drawnPoints = isDrawingWall ? wallDrawingPoints : isDrawingCable ? cableDrawingPoints : roomDrawingPoints;
    if (drawnPoints.length > 0) {
      const last = drawnPoints[drawnPoints.length - 1];
      setSnappedMousePos(snapToAngle(last, raw));
    } else {
      setSnappedMousePos(raw);
    }
  };

  const handleStartRoomDraw = () => { setToolMode('room'); setIsDrawingRoom(true); setRoomDrawingPoints([]); setIsPlacingDoor(false); setIsPlacingDistributor(false); };
  const handleFinishRoomDraw = (name: string) => {
    if (roomDrawingPoints.length >= 3 && activeFloor) project.addRoom(activeFloor.id, { id: crypto.randomUUID(), name, points: [...roomDrawingPoints] });
    setIsDrawingRoom(false); setRoomDrawingPoints([]);
  };
  const handleCancelRoomDraw = () => { setIsDrawingRoom(false); setRoomDrawingPoints([]); setToolMode('pointer'); };

  const handleStartCableDraw = (materialName: string) => {
    if (!activeCircuitId) return;
    setActiveMaterialName(materialName);
    setToolMode('cable'); setIsDrawingCable(true); setCableDrawingPoints([]);
  };
  const handleFinishCable = () => {
    if (cableDrawingPoints.length >= 2 && activeCircuitId && activeFloor) {
      project.addCable(activeFloor.id, { id: crypto.randomUUID(), circuitId: activeCircuitId, points: [...cableDrawingPoints], materialName: activeMaterialName || undefined });
    }
    setIsDrawingCable(false); setCableDrawingPoints([]);
  };
  const handleCancelCableDraw = () => { setIsDrawingCable(false); setCableDrawingPoints([]); setToolMode('pointer'); };

  const handleStartWallDraw = (kind: WallKind) => { setToolMode('wall'); setWallDrawingKind(kind); setWallDrawingPoints([]); setActiveWallId(null); };
  /** Uloží rozkreslenou stěnu; kreslení dál běží, aby šla hned nakreslit další. */
  const handleFinishWall = () => {
    if (wallDrawingKind && wallDrawingPoints.length >= 2 && activeFloor) {
      project.addWall(activeFloor.id, { id: crypto.randomUUID(), points: [...wallDrawingPoints], kind: wallDrawingKind });
    }
    setWallDrawingPoints([]);
  };
  const handleStopWallDraw = () => { setWallDrawingKind(null); setWallDrawingPoints([]); };

  /** Natočení značky v daném bodě: ke stěně (když je zapnuté přichytávání) plus ruční pootočení. */
  const placementRotation = (point: { x: number; y: number }): number => {
    const wall = snapEnabled ? getWallFacingRotation(point, rooms, canvasAspectRatio) : null;
    return ((wall ?? 0) + placingRotation) % 360;
  };

  const handlePlaceSchematicElement = async (x: number, y: number) => {
    if (!placingElementTypeId || !activeFloor || !id || readOnly) return;
    // Značka smí odkazovat jen na patro, které už je v databázi.
    if (!savedFloorIdsRef.current.has(activeFloor.id) && !(await saveNow())) {
      toast('Značku se nepodařilo umístit, protože se neuložilo patro.', 'error');
      return;
    }
    // Obor se standardní výškou projektu: nová značka ji přebírá, výška naposledy upravené značky se nekopíruje.
    const placedType = getTypeById(placingElementTypeId);
    const hasStandardHeight = !!placedType && !!standardHeights[disciplineOf(placedType)];
    const result = await addDesignElement({
      project_id: id,
      element_type_id: placingElementTypeId,
      floor_id: activeFloor.id,
      room_id: findRoomAtPoint({ x, y }, rooms) ?? null,
      x,
      y,
      rotation: placementRotation({ x, y }),
      label: null,
      note: null,
      circuit_id: placementDefaults.circuitId || activeCircuitId,
      mounting_height: hasStandardHeight ? null : placementDefaults.mountingHeight,
      quantity: 1,
      params: {},
      sort_order: currentFloorElements.length,
    });
    if (result.error || !result.data) {
      toast(`Značku se nepodařilo umístit: ${result.error ?? 'neznámá chyba'}`, 'error');
      return;
    }
    pushUndo({ type: 'add', element: elementStateOf(result.data) });
  };

  const assignProductToElement = useCallback(async (elementId: string, productId: string | null) => {
    if (!productId) {
      return;
    }
    await assignProduct({
      scope: 'element',
      scopeRefId: elementId,
      elementTypeId: null,
      productId,
      assignmentType: 'manual',
    });
  }, [assignProduct]);

  // ── Podklad a patra ─────────────────────────────────────────────────────────
  const openImport = (files?: File[]) => {
    if (readOnly) return;
    setImportFiles(files && files.length > 0 ? files : undefined);
    setImportOpen(true);
  };

  /**
   * Nahraje připravené stránky do úložiště a založí z nich patra. První stránka
   * doplní aktivní patro, pokud ještě nemá podklad; ostatní přibudou jako nová.
   * Chybu vyhazuje ven, dialog importu ji uživateli ukáže.
   */
  const handleImportPages = async (pages: ImportedFloorPage[]) => {
    if (!id || pages.length === 0 || readOnly) return;
    const current = latestFloorsRef.current;
    const active = current.find((f) => f.id === activeFloorId) ?? current[0];
    const fillId = active && !active.floorplanImg ? active.id : null;

    const uploaded: { page: ImportedFloorPage; patch: Partial<Floor> }[] = [];
    for (const page of pages) {
      const { path, dataUrl } = await uploadFloorImage(id, page.blob);
      uploaded.push({
        page,
        patch: {
          floorplanImg: dataUrl,
          imagePath: path,
          imageWidth: page.width,
          imageHeight: page.height,
          sourceName: page.sourceName,
          sourcePage: page.sourcePage,
          pageWidthMm: page.pageWidthMm,
          drawingRatios: page.drawingRatios,
          roomLabels: page.roomLabels,
        },
      });
    }

    const [first, ...rest] = uploaded;
    const added: Floor[] = (fillId ? rest : uploaded).map((u) => ({ ...createFloor(u.page.name), ...u.patch }));
    let scaleDropped = false;
    if (fillId && active?.scale?.aspectRatio && first.page.height > 0) {
      // Měřítko je zaměřené na starém podkladu; u obrázku s jiným poměrem stran by počítalo špatně.
      const ratio = first.page.width / first.page.height;
      scaleDropped = Math.abs(ratio - active.scale.aspectRatio) / active.scale.aspectRatio > 0.01;
    }

    flushNextRef.current = true;
    project.setFloors((prev) => [
      ...prev.map((f) => (f.id === fillId
        ? { ...f, ...first.patch, name: first.page.name.trim() || f.name, ...(scaleDropped ? { scale: undefined } : {}) }
        : f)),
      ...added,
    ]);
    setActiveFloorId(fillId ?? added[0]?.id ?? activeFloorId);
    setZoom(1);
    toast(
      scaleDropped
        ? 'Půdorys je nahraný. Měřítko patra bylo zrušeno, protože nový podklad má jiný poměr stran.'
        : pages.length > 1 ? `Nahráno: ${plural(pages.length, 'půdorys', 'půdorysy', 'půdorysů')}` : 'Půdorys je nahraný',
      'success',
    );
  };

  const handleRemoveUnderlay = async () => {
    if (!activeFloor || readOnly || !activeFloor.floorplanImg) return;
    if (!(await confirmDialog(`Odebrat podklad patra „${activeFloor.name}“? Značky a místnosti zůstanou a zobrazí se po nahrání nového podkladu.`))) return;
    project.setFloors((prev) => prev.map((f) => (f.id === activeFloor.id
      ? { ...f, floorplanImg: null, imagePath: null, imageWidth: undefined, imageHeight: undefined, sourceName: undefined, sourcePage: undefined }
      : f)));
  };

  const handleRemoveFloor = async (floor: Floor) => {
    if (readOnly || !id || floors.length <= 1) return;
    const marks = designElements.filter((el) => el.floor_id === floor.id).length;
    const detail = marks > 0 ? ` včetně ${plural(marks, 'značky', 'značek', 'značek')}` : '';
    if (!(await confirmDialog(`Smazat patro „${floor.name}“${detail}? Tento krok nejde vrátit.`))) return;
    if (marks > 0) {
      const { error } = await supabase.from('project_design_elements').delete().eq('project_id', id).eq('floor_id', floor.id);
      if (error) { toast(`Patro se nepodařilo smazat: ${error.message}`, 'error'); return; }
      await refetchDesignElements();
    }
    project.removeFloor(floor.id);
    // Kroky zpět by vracely značky na patro, které už neexistuje.
    setUndoStack([]);
    setRedoStack([]);
  };

  const startRename = (floor: typeof activeFloor) => {
    if (!floor) return;
    setEditingFloorId(floor.id); setEditingName(floor.name);
  };
  const commitRename = () => {
    if (editingFloorId && editingName.trim()) project.renameFloor(editingFloorId, editingName.trim());
    setEditingFloorId(null);
  };

  const cursorForMode = (): string => {
    if (readOnly) return 'default';
    if (toolMode === 'scale' && (scaleStep === 'point1' || scaleStep === 'point2')) return 'crosshair';
    if (toolMode === 'room' && (isDrawingRoom || isPlacingDistributor || isPlacingDoor)) return 'crosshair';
    if (toolMode === 'cable' && isDrawingCable) return 'crosshair';
    if (toolMode === 'dimension') return 'crosshair';
    if (toolMode === 'wall' && wallDrawingKind) return 'crosshair';
    if (toolMode === 'place' && placingElementTypeId) return 'crosshair';
    return 'default';
  };

  // ── Verze, odchod, původní návrh ────────────────────────────────────────────
  const handleSaveVersion = async (note: string) => {
    if (!id || readOnly) return;
    setVersionBusy(true);
    try {
      if (!(await saveNow())) {
        toast('Verzi nejde uložit, dokud se neuloží návrh.', 'error');
        return;
      }
      // Snímek se bere z databáze, aby obsahoval přesně to, co je uložené: patra i značky.
      const snapshot = await fetchDesignSnapshot(id);
      if (!snapshot) {
        toast('Verzi se nepodařilo uložit, návrh se nenačetl z databáze.', 'error');
        return;
      }
      const created = await createVersion({
        note: note.trim() || `Verze ${versions.length + 1}`,
        selectionData: snapshot.selectionData,
        floorplanData: snapshot.floorplanData,
      });
      if (created) toast('Verze byla uložena', 'success');
      else toast('Verzi se nepodařilo uložit.', 'error');
    } finally {
      setVersionBusy(false);
    }
  };

  const handleRestoreVersion = async (version: DesignVersion) => {
    if (!id || readOnly) return;
    if (!isNewFormatVersion(version.selection_data)) {
      toast('Verze z původního návrháře nejde obnovit do nového návrhu. Zobrazíte ji z karty Návrh u projektu.', 'error');
      return;
    }
    setVersionBusy(true);
    try {
      // Rozpracované změny se nejdřív uloží, aby obnovený stav hned nepřepsaly.
      await saveNow();
      const { error } = await restoreDesignSnapshot(id, version.selection_data, version.floorplan_data);
      if (error) { toast(error, 'error'); return; }
      setUndoStack([]);
      setRedoStack([]);
      setActiveElementId(null);
      setSelectedElementIds(new Set());
      setVersionDrawerOpen(false);
      // Verze obsahuje i přiřazení produktů a vícerámečky, proto se načtou znovu.
      await Promise.all([loadDesign(), refetchDesignElements(), refetchAssignments(), refetchMountingGroups()]);
      toast(`Verze V${version.version_number} je obnovená`, 'success');
    } finally {
      setVersionBusy(false);
    }
  };

  /** Odchod z návrháře: nejdřív doukládat, potom teprve pryč. */
  const handleSiteSave = async () => {
    if (!(await saveNow())) {
      toast('Poslední změny návrhu se nepodařilo uložit, verze ze stavby se neuložila. Zkuste to znovu.', 'error');
      return;
    }
    try {
      const result = await site.saveSiteVersion(user?.id ?? null);
      setSiteSaveResult(result);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Stav ze stavby se nepodařilo uložit.', 'error');
    }
  };

  const leaveTo = async (path: string) => {
    if (!readOnly && !(await saveNow())
      && !(await confirmDialog({ title: 'Poslední změny se nepodařilo uložit', message: 'Opustit návrhář i tak?', confirmLabel: 'Opustit návrhář', tone: 'danger' }))) return;
    navigate(path);
  };

  const showLegacyDesign = async () => {
    if (!(await saveNow())
      && !(await confirmDialog({ title: 'Poslední změny se nepodařilo uložit', message: 'Přejít na původní návrh i tak?', confirmLabel: 'Přejít', tone: 'danger' }))) return;
    setSearchParams({ puvodni: '1' });
  };

  const handleStartNewDesign = async () => {
    if (!id) return;
    if (!(await confirmDialog({ message: 'Začít nový návrh? Původní návrh zůstane uložený a půjde kdykoli zobrazit, upravovat ho ale už nepůjde.', confirmLabel: 'Začít nový návrh' }))) return;
    const { error } = await saveDesignFloors(id, [createFloor('1. NP')]);
    if (error) { toast(error, 'error'); return; }
    await loadDesign();
  };

  const handlePrint = () => {
    const opened = printFloorplans({
      title: project.meta.project || 'Půdorys',
      client: project.meta.client,
      floors,
      elements: designElements,
      getType: (el) => getTypeById(el.element_type_id) ?? el.element_type,
      colorOf: (type) => markColor(type.category),
      standardHeights,
    });
    if (!opened) toast('Tisk se nepodařilo otevřít. Povolte pro tuto stránku vyskakovací okna.', 'error');
  };

  const disciplineTotals = useMemo(
    () => countByDiscipline(designElements, getTypeById),
    [designElements, getTypeById],
  );

  if (catalogLoading || !projectLoaded) {
    return (
      <div className="h-full flex items-center justify-center">
        <div className="text-center">
          <div className="w-8 h-8 border-2 border-slate-300 border-t-blue-600 rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm text-slate-500">Načítám editor...</p>
        </div>
      </div>
    );
  }

  const rightPanelToolContent = () => {
    if (toolMode === 'scale') return <ScaleCalibrator scale={activeFloor?.scale} scaleStep={scaleStep} onStart={handleStartScale} onSetDistance={handleSetScaleDistance} onClear={handleClearScale} onCancel={handleCancelScale} />;
    if (toolMode === 'room') {
      const allDoors = rooms.flatMap((r) => (r.doors ?? []).map((d) => ({ door: d, room: r })));
      return (
        <>
          <RoomEditor rooms={rooms} drawingPoints={roomDrawingPoints} isDrawing={isDrawingRoom} scale={activeFloor?.scale} onStartDraw={handleStartRoomDraw} onFinishDraw={handleFinishRoomDraw} onCancelDraw={handleCancelRoomDraw} onRemoveRoom={(roomId) => { if (activeFloor) project.removeRoom(activeFloor.id, roomId); }} onRenameRoom={(roomId, name) => { if (activeFloor) project.renameRoom(activeFloor.id, roomId, name); }} onUpdateBathroomLayout={(roomId, layout) => { if (activeFloor) project.updateRoomBathroomLayout(activeFloor.id, roomId, layout); }} onUpdateRoomLabel={(roomId, updates) => { if (activeFloor) project.updateRoomLabel(activeFloor.id, roomId, updates); }} />
          <div className="border-t border-white/10 p-4">
            <div className="text-[10px] font-extrabold uppercase tracking-widest text-slate-400 mb-3 flex items-center gap-2">
              <DoorOpen className="w-3.5 h-3.5" />
              Dveře {allDoors.length > 0 && <span className="bg-white/[0.06] px-1.5 py-0.5 rounded text-[10px]">{allDoors.length}</span>}
            </div>
            {!isPlacingDoor ? (
              <button
                onClick={() => { setIsPlacingDoor(true); setIsDrawingRoom(false); setIsPlacingDistributor(false); }}
                className="w-full bg-amber-500/10 text-amber-400 border border-amber-200 py-2 rounded-xl font-extrabold text-xs hover:bg-amber-500/20 transition flex items-center justify-center gap-2"
              >
                <Plus className="w-3 h-3" /> Umístit dveře
              </button>
            ) : (
              <div>
                <div className="bg-amber-500/10 border border-amber-200 rounded-xl p-2.5 mb-3 text-xs text-amber-400">
                  Klikni na stěnu místnosti pro umístění dveří.
                </div>
                <div className="flex items-center gap-2 mb-3">
                  <label className="text-[11px] font-extrabold text-slate-400">Šířka:</label>
                  <div className="flex items-center gap-1">
                    {[0.6, 0.7, 0.8, 0.9, 1.0].map((w) => (
                      <button
                        key={w}
                        onClick={() => setDoorWidthM(w)}
                        className={`px-2 py-1 rounded-lg text-[10px] font-extrabold transition ${
                          doorWidthM === w ? 'bg-slate-900 text-white' : 'bg-white/[0.06] text-slate-400 hover:bg-white/[0.08]'
                        }`}
                      >
                        {w}m
                      </button>
                    ))}
                  </div>
                </div>
                <button
                  onClick={() => setIsPlacingDoor(false)}
                  className="w-full bg-white/[0.06] text-slate-400 py-1.5 rounded-xl font-extrabold text-xs hover:bg-white/[0.08] transition"
                >
                  Hotovo
                </button>
              </div>
            )}
            {allDoors.length > 0 && (
              <div className="space-y-1 mt-3">
                {allDoors.map(({ door, room }) => (
                  <div key={door.id} className="flex items-center gap-2 text-[11px] bg-navy-800/60 rounded-lg px-2.5 py-1.5 border border-white/[0.06]">
                    <DoorOpen className="w-3 h-3 text-amber-500 shrink-0" />
                    <span className="font-extrabold text-slate-300 truncate flex-1">{room.name}</span>
                    <span className="text-slate-400">{door.widthM}m</span>
                    <button
                      onClick={() => { if (activeFloor) project.removeRoomDoor(activeFloor.id, room.id, door.id); }}
                      className="p-0.5 rounded text-slate-400 hover:text-red-500 transition"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
          <DistributorEditor distributors={activeFloor?.distributors ?? []} isPlacing={isPlacingDistributor} onStartPlace={() => { setIsPlacingDistributor(true); setIsPlacingDoor(false); setIsDrawingRoom(false); }} onCancelPlace={() => setIsPlacingDistributor(false)} onRemove={(distId) => { if (activeFloor) project.removeDistributor(activeFloor.id, distId); }} />
        </>
      );
    }
    if (toolMode === 'heating') return <HeatingSection rooms={rooms} scale={activeFloor?.scale} heatingSystems={heatingSystems} onUpdateRoomHeating={(roomId, sysId, cfg) => { if (activeFloor) project.updateRoomHeating(activeFloor.id, roomId, sysId, cfg); }} onUpdateRoomHeatingConfig={(roomId, key, val) => { if (activeFloor) project.updateRoomHeatingConfig(activeFloor.id, roomId, key, val); }} onAddRoomDoor={(roomId, door) => { if (activeFloor) project.addRoomDoor(activeFloor.id, roomId, door); }} onRemoveRoomDoor={(roomId, doorId) => { if (activeFloor) project.removeRoomDoor(activeFloor.id, roomId, doorId); }} />;
    if (toolMode === 'lighting') return <LightingSection rooms={rooms} scale={activeFloor?.scale} lightingNorms={lightingNorms} roomLightingData={roomLightingData} onUpdateRoomLighting={(roomId, roomType, requiredLux) => { if (!activeFloor) return; project.setFloors(prev => prev.map(f => { if (f.id !== activeFloor.id) return f; return { ...f, rooms: (f.rooms ?? []).map(r => r.id === roomId ? { ...r, roomType, requiredLux } : r) }; })); }} />;
    if (toolMode === 'ventilation') return <VentilationSection rooms={rooms} scale={activeFloor?.scale} onUpdateRoomVentilation={(roomId, updates) => { if (activeFloor) project.updateRoomVentilation(activeFloor.id, roomId, updates); }} />;
    if (toolMode === 'cable') return <CableEditor circuits={circuits} cables={cables} scale={activeFloor?.scale} activeCircuitId={activeCircuitId} isDrawing={isDrawingCable} drawingPoints={cableDrawingPoints} materials={materials} hiddenCircuitIds={hiddenCircuitIds} onToggleCircuitVisibility={(circuitId) => { setHiddenCircuitIds(prev => { const next = new Set(prev); if (next.has(circuitId)) next.delete(circuitId); else next.add(circuitId); return next; }); }} onAddCircuit={(circuit) => { if (activeFloor) { project.addCircuit(activeFloor.id, circuit); setActiveCircuitId(circuit.id); } }} onRemoveCircuit={(circuitId) => { if (activeFloor) project.removeCircuit(activeFloor.id, circuitId); }} onUpdateCircuit={(circuitId, updates) => { if (activeFloor) project.updateCircuit(activeFloor.id, circuitId, updates); }} onSelectCircuit={setActiveCircuitId} onStartDraw={handleStartCableDraw} onFinishCable={handleFinishCable} onCancelDraw={handleCancelCableDraw} onRemoveCable={(cableId) => { if (activeFloor) project.removeCable(activeFloor.id, cableId); }} />;
    if (toolMode === 'wall') return (
      <WallsPanel
        walls={walls}
        scale={activeFloor?.scale}
        defaultKind={defaultWallKind}
        onDefaultKindChange={(kind) => projectPricing.update({ wallKind: kind === DEFAULT_WALL_KIND ? null : kind })}
        drawingKind={wallDrawingKind}
        drawingPointCount={wallDrawingPoints.length}
        activeWallId={activeWallId}
        onStartDraw={handleStartWallDraw}
        onFinishWall={handleFinishWall}
        onStopDraw={handleStopWallDraw}
        onSelect={setActiveWallId}
        onUpdateKind={(wallId, kind) => { if (activeFloor) project.updateWall(activeFloor.id, wallId, { kind }); }}
        onRemove={(wallId) => { if (activeFloor) project.removeWall(activeFloor.id, wallId); if (activeWallId === wallId) setActiveWallId(null); }}
      />
    );
    if (toolMode === 'dimension') return (
      <div className="p-4 border-b border-white/10">
        <div className="text-[10px] font-extrabold uppercase tracking-widest text-slate-400 mb-3 flex items-center gap-2">
          Kóty {dimensions.length > 0 && <span className="bg-white/[0.06] px-1.5 py-0.5 rounded text-[10px]">{dimensions.length}</span>}
        </div>
        {dimTempPoints.length === 1 && <div className="bg-blue-500/10 border border-blue-200 rounded-xl p-2.5 mb-3 text-xs font-extrabold text-blue-400">Klikni na druhý bod kóty.</div>}
        {dimTempPoints.length === 0 && dimensions.length === 0 && <div className="bg-white/[0.04] border border-white/[0.06] rounded-xl p-2.5 text-xs text-slate-500">Klikni na půdorys pro první bod kóty.</div>}
        {dimensions.length > 0 && (
          <div className="space-y-1">
            {dimensions.map((dim) => {
              const s = activeFloor?.scale;
              let label = '—';
              if (s) {
                const dx = dim.p2.x - dim.p1.x; const dy = dim.p2.y - dim.p1.y;
                const dist = Math.sqrt(dx * dx + dy * dy);
                const calibDist = Math.sqrt((s.p2.x - s.p1.x) ** 2 + (s.p2.y - s.p1.y) ** 2);
                if (calibDist > 0) label = `${((dist / calibDist) * s.realDistanceM).toFixed(2)} m`;
              }
              return (
                <div key={dim.id} className="flex items-center justify-between text-[11px] bg-navy-800/60 rounded-lg px-2.5 py-1.5 border border-white/[0.06]">
                  <span className="font-extrabold text-blue-400">{label}</span>
                  <button onClick={() => { if (activeFloor) project.removeDimension(activeFloor.id, dim.id); }} className="p-0.5 rounded text-slate-400 hover:text-red-500 transition"><X className="w-3 h-3" /></button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
    return null;
  };

  const toolContent = rightPanelToolContent();
  const fullPanelTool = toolContent && ['ventilation', 'heating', 'lighting', 'cable', 'dimension', 'scale', 'wall'].includes(toolMode);
  const showTabbedPanel = !fullPanelTool;

  const placingType = placingElementTypeId ? getTypeById(placingElementTypeId) ?? null : null;
  const totalMarks = disciplineTotals.reduce((sum, d) => sum + d.count, 0);
  const activeFloorMarks = currentFloorElements.reduce((sum, el) => sum + (el.quantity || 1), 0);
  // Barvy kategorií jsou laděné na tmavé pozadí; na bílém výkresu se kreslí tmavším odstínem.
  const markColor = (category: string) => inkColor(categoryColorMap[category]);
  const topButton = 'bg-navy-800/60 border border-white/[0.08] p-2 rounded-xl transition';

  const legacyPins = new Map<string, { name: string; count: number }>();
  if (readOnly) {
    for (const pin of floorPins) {
      const entry = legacyPins.get(pin.productId);
      if (entry) entry.count += 1;
      else legacyPins.set(pin.productId, { name: pin.product.name, count: 1 });
    }
  }
  const legacyMarks = new Map<string, { name: string; count: number }>();
  if (readOnly) {
    for (const el of currentFloorElements) {
      const type = getTypeById(el.element_type_id) ?? el.element_type;
      const entry = legacyMarks.get(el.element_type_id);
      if (entry) entry.count += el.quantity || 1;
      else legacyMarks.set(el.element_type_id, { name: type?.name ?? 'Neznámá značka', count: el.quantity || 1 });
    }
  }

  const panelBody = readOnly ? (
    <div className="flex-1 overflow-y-auto p-4 space-y-4">
      <div className="flex items-center gap-2 text-[10px] font-extrabold uppercase tracking-widest text-amber-300">
        <Lock className="w-3.5 h-3.5" /> Původní návrh · {activeFloor?.name ?? 'patro'}
      </div>
      {legacyPins.size === 0 && legacyMarks.size === 0 && (
        <p className="text-xs text-slate-500">Na tomto patře nejsou žádné produkty ani značky.</p>
      )}
      {legacyPins.size > 0 && (
        <section>
          <h3 className="text-[10px] font-extrabold uppercase tracking-widest text-slate-400 mb-2">Produkty</h3>
          <ul className="space-y-1">
            {Array.from(legacyPins.entries()).map(([productId, entry]) => (
              <li key={productId} className="flex items-center gap-2 text-xs text-slate-300 bg-white/[0.04] border border-white/[0.06] rounded-lg px-2.5 py-1.5">
                <span className="flex-1 truncate">{entry.name}</span>
                <span className="font-extrabold text-white tabular-nums">{entry.count}×</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {legacyMarks.size > 0 && (
        <section>
          <h3 className="text-[10px] font-extrabold uppercase tracking-widest text-slate-400 mb-2">Značky</h3>
          <ul className="space-y-1">
            {Array.from(legacyMarks.entries()).map(([typeId, entry]) => (
              <li key={typeId} className="flex items-center gap-2 text-xs text-slate-300 bg-white/[0.04] border border-white/[0.06] rounded-lg px-2.5 py-1.5">
                <span className="flex-1 truncate">{entry.name}</span>
                <span className="font-extrabold text-white tabular-nums">{entry.count}×</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  ) : (
    <>
      {designElements.length > 0 && (
        <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-white/10 shrink-0">
          <span className="text-[11px] text-slate-400">
            {designElements.length} {designElements.length === 1 ? 'značka' : designElements.length < 5 ? 'značky' : 'značek'} v půdorysu
          </span>
          <button
            onClick={() => void leaveTo(`/projekty/${id}/prirazeni`)}
            title="Produkty, doplňky, ceny a vytvoření nabídky"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[10px] font-extrabold bg-emerald-600 text-white hover:bg-emerald-700 transition"
          >
            Výkaz a nabídka
          </button>
        </div>
      )}
      <div className="flex border-b border-white/10 shrink-0">
        {(['schematic', 'used', 'rooms'] as RightTab[]).map((tab) => (
          <button
            key={tab}
            onClick={() => setRightTab(tab)}
            className={`flex-1 px-3 py-2.5 text-[11px] font-extrabold uppercase tracking-wider transition border-b-2 ${
              rightTab === tab
                ? 'text-blue-400 border-blue-600 bg-blue-500/10'
                : 'text-slate-500 border-transparent hover:text-slate-300 hover:bg-white/[0.04]'
            }`}
          >
            {tab === 'schematic' ? 'Značky' : tab === 'used' ? 'Použité' : 'Místnosti'}
          </button>
        ))}
      </div>
      <div className="flex-1 overflow-hidden">
        {rightTab === 'schematic' && (
          <SymbolPalette
            elementTypes={elementTypes}
            placedElements={designElements}
            activeTypeId={placingElementTypeId}
            onStartPlacing={handleStartPlacingElement}
          />
        )}
        {rightTab === 'used' && (
          <UsedSchematicPanel
            elements={currentFloorElements}
            elementTypes={elementTypes}
            rooms={rooms}
            products={products}
            assignments={assignments}
            productKindMap={productKindMap}
            categoryColorMap={categoryColorMap}
            onSelectElement={(elId) => { setActiveElementId(elId); handleToolModeChange('pointer'); }}
            onDeleteElement={(elId) => { void deleteElements([elId]); }}
            onAssignProduct={assignProductToElement}
            onBulkAssignProduct={(elementIds, productId) => {
              if (!productId) return;
              const alreadyAssigned = elementIds.filter((elId) => {
                const el = designElements.find((item) => item.id === elId);
                const resolved = resolveForElement(elId, el?.element_type_id || '', el?.room_id || null);
                return resolved.sourceLevel === 'element' && resolved.effectiveProductId;
              });
              if (alreadyAssigned.length > 0) {
                setBulkAssignDialog({ elementIds, productId, alreadyAssigned });
              } else {
                for (const elId of elementIds) {
                  assignProductToElement(elId, productId);
                }
              }
            }}
            activeElementId={activeElementId}
          />
        )}
                {rightTab === 'rooms' && (
                  <div className="overflow-auto h-full">
                    <div className="border-b border-white/10">
                      <button
                        onClick={() => setRoomsExpanded(!roomsExpanded)}
                        className="w-full px-4 py-3 flex items-center gap-2 hover:bg-white/[0.04] transition"
                      >
                        <Square className="w-3.5 h-3.5 text-teal-500" />
                        <span className="text-[10px] font-extrabold uppercase tracking-widest text-slate-400 flex-1 text-left">
                          Místnosti
                        </span>
                        {rooms.length > 0 && (
                          <span className="text-[10px] font-extrabold bg-white/[0.06] text-slate-500 px-1.5 py-0.5 rounded">
                            {rooms.length}
                            {activeFloor?.scale && (
                              <span className="ml-1 text-teal-600">
                                {rooms.reduce((sum, r) => sum + polygonAreaM2(r.points, activeFloor.scale!), 0).toFixed(0)} m2
                              </span>
                            )}
                          </span>
                        )}
                        {roomsExpanded ? <ChevronUp className="w-3.5 h-3.5 text-slate-400" /> : <ChevronDown className="w-3.5 h-3.5 text-slate-400" />}
                      </button>
                      {!roomsExpanded && !isDrawingRoom && (
                        <div className="px-4 pb-3">
                          <button
                            onClick={handleStartRoomDraw}
                            className="w-full bg-white/[0.06] text-slate-300 py-2 rounded-xl font-extrabold text-xs hover:bg-white/[0.08] transition flex items-center justify-center gap-2"
                          >
                            <Plus className="w-3 h-3" /> Nakreslit místnost
                          </button>
                        </div>
                      )}
                      {(roomsExpanded || isDrawingRoom) && (
                        <RoomEditor
                          rooms={rooms}
                          drawingPoints={roomDrawingPoints}
                          isDrawing={isDrawingRoom}
                          scale={activeFloor?.scale}
                          onStartDraw={handleStartRoomDraw}
                          onFinishDraw={handleFinishRoomDraw}
                          onCancelDraw={handleCancelRoomDraw}
                          onRemoveRoom={(roomId) => { if (activeFloor) project.removeRoom(activeFloor.id, roomId); }}
                          onRenameRoom={(roomId, name) => { if (activeFloor) project.renameRoom(activeFloor.id, roomId, name); }}
                          onUpdateBathroomLayout={(roomId, layout) => { if (activeFloor) project.updateRoomBathroomLayout(activeFloor.id, roomId, layout); }}
                          onUpdateRoomLabel={(roomId, updates) => { if (activeFloor) project.updateRoomLabel(activeFloor.id, roomId, updates); }}
                        />
                      )}
                    </div>
                    <CableEditor
                      circuits={circuits}
                      cables={cables}
                      scale={activeFloor?.scale}
                      activeCircuitId={activeCircuitId}
                      isDrawing={isDrawingCable}
                      drawingPoints={cableDrawingPoints}
                      materials={materials}
                      hiddenCircuitIds={hiddenCircuitIds}
                      onToggleCircuitVisibility={(circuitId) => {
                        setHiddenCircuitIds(prev => {
                          const next = new Set(prev);
                          if (next.has(circuitId)) next.delete(circuitId);
                          else next.add(circuitId);
                          return next;
                        });
                      }}
                      onAddCircuit={(circuit) => { if (activeFloor) { project.addCircuit(activeFloor.id, circuit); setActiveCircuitId(circuit.id); } }}
                      onRemoveCircuit={(circuitId) => { if (activeFloor) project.removeCircuit(activeFloor.id, circuitId); }}
                      onUpdateCircuit={(circuitId, updates) => { if (activeFloor) project.updateCircuit(activeFloor.id, circuitId, updates); }}
                      onSelectCircuit={setActiveCircuitId}
                      onStartDraw={handleStartCableDraw}
                      onFinishCable={handleFinishCable}
                      onCancelDraw={handleCancelCableDraw}
                      onRemoveCable={(cableId) => { if (activeFloor) project.removeCable(activeFloor.id, cableId); }}
                    />
                  </div>
                )}
      </div>
    </>
  );

  return (
    <div className="flex flex-col h-full">
      <div className="h-12 bg-white/[0.06] border-b flex items-center px-3 gap-2 shrink-0 relative z-30">
        <button onClick={() => void leaveTo(id ? `/projekty/${id}${siteMode ? '?tab=execution' : ''}` : '/projekty')} className="flex items-center gap-1.5 text-slate-500 hover:text-white transition px-2 py-1.5 rounded-xl hover:bg-white/[0.06] shrink-0">
          <ArrowLeft className="w-4 h-4" />
          <span className="text-sm font-extrabold hidden sm:inline">Zpět</span>
        </button>
        <div className="w-px h-7 bg-white/[0.08]" />

        <div className="flex items-center gap-1 overflow-x-auto py-1 min-w-0">
          {floors.map((floor) => (
            <div key={floor.id} className="flex items-center gap-0.5 shrink-0">
              {editingFloorId === floor.id ? (
                <input autoFocus value={editingName} onChange={(e) => setEditingName(e.target.value)} onBlur={commitRename} onKeyDown={(e) => { if (e.key === 'Enter') commitRename(); }} className="px-2 py-1 rounded-lg border border-blue-300 text-sm font-extrabold focus:outline-none focus:ring-2 focus:ring-blue-500/20 w-24" />
              ) : (
                <button onClick={() => setActiveFloorId(floor.id)} className={`px-3 py-1.5 rounded-xl text-xs font-extrabold transition ${activeFloor?.id === floor.id ? 'bg-slate-900 text-white shadow' : 'bg-white/[0.06] text-slate-400 hover:bg-white/[0.08]'}`}>
                  {floor.name}
                  {floor.floorplanImg && <span className="ml-1 w-1.5 h-1.5 rounded-full bg-emerald-400 inline-block" />}
                </button>
              )}
              {!readOnly && activeFloor?.id === floor.id && (
                <>
                  <button onClick={() => startRename(floor)} className="p-0.5 rounded text-slate-400 hover:text-slate-200 transition" title="Přejmenovat patro"><Pencil className="w-2.5 h-2.5" /></button>
                  <button onClick={() => { const newId = project.duplicateFloor(floor.id); if (newId) setActiveFloorId(newId); }} className="p-0.5 rounded text-slate-400 hover:text-blue-500 transition" title="Kopírovat patro (podklad, místnosti a trasy, bez značek)"><Copy className="w-2.5 h-2.5" /></button>
                  {floors.length > 1 && (
                    <button onClick={() => void handleRemoveFloor(floor)} className="p-0.5 rounded text-slate-400 hover:text-red-500 transition" title="Smazat patro"><X className="w-2.5 h-2.5" /></button>
                  )}
                </>
              )}
            </div>
          ))}
          {!readOnly && (
            <button onClick={project.addFloor} className="px-2 py-1.5 rounded-xl bg-white/[0.06] text-slate-400 hover:bg-white/[0.08] transition flex items-center gap-1 text-xs font-extrabold shrink-0">
              <Plus className="w-3 h-3" /> Patro
            </button>
          )}
        </div>

        <div className="flex-1" />

        {/* Průvodce kroky se na užších oknech skrývá, aby zbylo místo na záložky pater;
            k výkazu vede i tlačítko nad výkresem a v pravém panelu. */}
        {!readOnly && !siteMode && (
          <div className="shrink-0 hidden 2xl:block">
            <DesignWorkflowStepper
              currentStep={workflowStep}
              onStepClick={(step) => {
                setWorkflowStep(step);
                if (step === 'assign') void leaveTo(`/projekty/${id}/prirazeni`);
                else if (step === 'quote') void leaveTo(`/projekty/${id}?tab=quotes`);
              }}
              completedSteps={workflow.completedSteps}
              canProceed={workflow.canProceed}
            />
          </div>
        )}

        <div className="flex-1 hidden lg:block" />

        {!readOnly && toolMode === 'place' && placingType && (
          <div className="flex items-center gap-2 bg-blue-500/10 border border-blue-200 rounded-xl px-3 py-1.5 shrink-0 text-blue-300">
            <ElementTypeGlyph type={placingType} size={18} />
            <span className="text-xs font-extrabold truncate max-w-[140px]">{placingType.name}</span>
            <button onClick={stopPlacing} className="bg-white/[0.06] border border-blue-200 text-blue-400 px-2 py-1 rounded-lg font-extrabold text-[11px] hover:bg-blue-500/10 transition flex items-center gap-1" title="Ukončit umisťování (Esc)">
              <Check className="w-3 h-3" /> Hotovo
            </button>
          </div>
        )}

        <div className="flex items-center gap-1.5 shrink-0">
          {!readOnly && (
            <>
              {saveStatus === 'error' ? (
                <button onClick={() => void saveNow()} title={saveError ?? 'Návrh se nepodařilo uložit'} className="hidden sm:flex items-center gap-1 text-[11px] font-extrabold text-red-300 bg-red-500/10 border border-red-400/40 px-2 py-1.5 rounded-xl hover:bg-red-500/20 transition">
                  <AlertTriangle className="w-3 h-3" /> Neuloženo, zkusit znovu
                </button>
              ) : (
                <span className="hidden sm:flex items-center gap-1 text-[11px] font-semibold text-slate-400 px-1" aria-live="polite">
                  {saveStatus === 'saved'
                    ? <><Check className="w-3 h-3 text-emerald-400" /> Uloženo</>
                    : <><Loader2 className="w-3 h-3 animate-spin" /> Ukládám…</>}
                </span>
              )}
              <button onClick={() => void handleUndo()} disabled={undoStack.length === 0} className={`${topButton} ${undoStack.length === 0 ? 'text-slate-600 cursor-not-allowed' : 'text-slate-400 hover:bg-white/[0.04]'}`} title="Zpět (Ctrl+Z)">
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button onClick={() => void handleRedo()} disabled={redoStack.length === 0} className={`${topButton} ${redoStack.length === 0 ? 'text-slate-600 cursor-not-allowed' : 'text-slate-400 hover:bg-white/[0.04]'}`} title="Znovu (Ctrl+Y)">
                <Redo2 className="w-3.5 h-3.5" />
              </button>
              <button onClick={() => setSnapEnabled((v) => !v)} aria-pressed={snapEnabled} className={`${topButton} ${snapEnabled ? 'text-blue-300 border-blue-400/40 bg-blue-500/10' : 'text-slate-500 hover:bg-white/[0.04]'}`} title={snapEnabled ? 'Přichytávání ke stěnám a zarovnání je zapnuté' : 'Přichytávání je vypnuté'}>
                <Magnet className="w-3.5 h-3.5" />
              </button>
              <div className="w-px h-6 bg-white/[0.08]" />
              {!siteMode && (<>
              <button onClick={() => void leaveTo(`/projekty/${id}/navrh/pruvodce`)} className={`${topButton} text-slate-400 hover:bg-white/[0.04] flex items-center gap-1.5`} title="Průvodce návrhem: podklad, měřítko, zadání, místnosti a jejich vybavení">
                <Wand2 className="w-3.5 h-3.5" />
                <span className="hidden xl:inline text-[11px] font-extrabold">Průvodce</span>
              </button>
              <button onClick={() => setShowStandards(true)} className={`${topButton} text-slate-400 hover:bg-white/[0.04] flex items-center gap-1.5`} title="Standardy projektu: výšky osazení vypínačů a zásuvek, materiál stěn">
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span className="hidden xl:inline text-[11px] font-extrabold">Standardy</span>
              </button>
              <button onClick={() => openImport()} className={`${topButton} text-slate-400 hover:bg-white/[0.04]`} title="Nahrát půdorys (PDF nebo obrázek)">
                <Upload className="w-3.5 h-3.5" />
              </button>
              {activeFloor?.floorplanImg && (
                <button onClick={handleRemoveUnderlay} className={`${topButton} text-slate-400 hover:bg-white/[0.04]`} title="Odebrat podklad tohoto patra">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
              </>)}
              <button onClick={handlePrint} className={`${topButton} text-slate-400 hover:bg-white/[0.04]`} title="Tisk nebo PDF s legendou značek">
                <Printer className="w-3.5 h-3.5" />
              </button>
              <button onClick={() => setVersionDrawerOpen(true)} className={`${topButton} text-slate-400 hover:bg-white/[0.04] flex items-center gap-1.5`} title="Historie verzí a uložení verze">
                <History className="w-3.5 h-3.5" />
                {versions.length > 0 && <span className="text-[10px] font-extrabold tabular-nums">{versions.length}</span>}
              </button>
              {hasLegacyDesign && !siteMode && (
                <button onClick={() => void showLegacyDesign()} className="hidden lg:block text-[11px] font-semibold text-slate-400 hover:text-white px-2 py-1.5 rounded-xl hover:bg-white/[0.06] transition" title="Zobrazit původní návrh s piny (jen ke čtení)">
                  Původní návrh
                </button>
              )}
            </>
          )}
          <button onClick={() => setMobileSidebarOpen(true)} className={`md:hidden ${topButton} text-slate-400 hover:bg-white/[0.04]`} title="Otevřít panel">
            <PanelRightOpen className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {siteMode && !readOnly && (
        <SiteModeBar
          baselineLabel={site.baseline ? versionTitle(site.baseline.version) : null}
          counts={site.counts}
          saving={site.saving}
          dirtyHint={saveStatus === 'saving'}
          noteMode={siteNoteMode}
          notesCount={allSiteNotesCount}
          fullscreen={isFullscreen}
          onSave={() => void handleSiteSave()}
          onClose={() => void leaveTo(`/projekty/${id}?tab=execution`)}
          onToggleNoteMode={() => setSiteNoteMode((v) => !v)}
          onToggleFullscreen={canFullscreen ? toggleFullscreen : null}
        />
      )}
      {!siteMode && officeSiteNotice && (
        <div className="shrink-0 bg-orange-500/10 border-b border-orange-400/40 px-4 py-2 flex items-center gap-3 flex-wrap text-xs text-orange-100">
          <span className="font-extrabold">Návrh se upravuje v realizaci.</span>
          <span className="flex-1 min-w-[200px] text-orange-200/80">Poslední úprava ze stavby: {officeSiteNotice}. Změny tady se projeví i na stavbě.</span>
          <button onClick={() => void leaveTo(`/projekty/${id}/stavba`)} className="px-3 py-1.5 rounded-lg font-extrabold bg-orange-600 text-white hover:bg-orange-700 transition">Otevřít návrh na stavbě</button>
        </div>
      )}

      {readOnly && (
        <div className="shrink-0 bg-amber-500/10 border-b border-amber-400/30 px-4 py-2.5 flex items-center gap-3 flex-wrap">
          <Lock className="w-4 h-4 text-amber-300 shrink-0" />
          <div className="text-xs text-amber-100 flex-1 min-w-[220px]">
            <span className="font-extrabold">Původní návrh{legacyVersionLabel ? ` (${legacyVersionLabel})` : ''} je jen ke čtení.</span>{' '}
            Vznikl ve starém návrháři s piny produktů. Zůstává uložený, upravovat ho ale už nejde.
          </div>
          {hasNewDesign ? (
            <button onClick={() => setSearchParams({})} className="px-3 py-1.5 rounded-lg text-xs font-extrabold bg-blue-600 text-white hover:bg-blue-700 transition">
              Přejít na nový návrh
            </button>
          ) : (
            <button onClick={() => void handleStartNewDesign()} className="px-3 py-1.5 rounded-lg text-xs font-extrabold bg-blue-600 text-white hover:bg-blue-700 transition">
              Začít nový návrh
            </button>
          )}
        </div>
      )}

      <div className="flex-1 flex overflow-hidden">
        <FloorplanToolbar
          mode={toolMode}
          onModeChange={handleToolModeChange}
          hasScale={!!activeFloor?.scale}
          hasImage={!!activeFloor?.floorplanImg}
          visibleLayers={visibleLayers}
          onToggleLayer={(type) => setVisibleLayers((prev) => ({ ...prev, [type]: !prev[type] }))}
          showGrid={showGrid}
          onToggleGrid={() => setShowGrid((prev) => !prev)}
          showHeatingPipes={showHeatingPipes}
          onToggleHeatingPipes={() => setShowHeatingPipes((prev) => !prev)}
          pinSize={pinSize}
          onPinSizeChange={setPinSize}
          schematicSymbolScale={schematicSymbolScale}
          onSchematicSymbolScaleChange={setSchematicSymbolScale}
          isSchematicMode={!readOnly || floorPins.length === 0}
          secondaryTools={SECONDARY_TOOLS}
          hiddenTools={HIDDEN_TOOLS}
          scaleOptional
          readOnly={readOnly}
          wallTool
        />

        <div
          ref={scrollContainerRef}
          className="flex-1 bg-white/[0.06] overflow-auto relative"
          style={{ touchAction: 'pan-x pan-y' }}
          onWheel={handleWheel}
          onDragOver={(e) => {
            if (readOnly || !e.dataTransfer.types.includes('Files')) return;
            e.preventDefault();
            setDropActive(true);
          }}
          onDragLeave={(e) => {
            if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
            setDropActive(false);
          }}
          onDrop={(e) => {
            if (readOnly || !e.dataTransfer.types.includes('Files')) return;
            e.preventDefault();
            setDropActive(false);
            openImport(Array.from(e.dataTransfer.files));
          }}
        >
          {dropActive && (
            <div className="sticky top-3 z-40 h-0 pointer-events-none">
              <div className="mx-3 rounded-2xl border-2 border-dashed border-blue-400 bg-slate-900/90 text-blue-200 text-sm font-extrabold px-4 py-6 text-center shadow-2xl">
                Pusťte soubor a půdorys se nahraje
              </div>
            </div>
          )}
          {!readOnly && !siteMode && designElements.length > 0 && workflow.nextRecommendedStep && workflow.nextRecommendedStep !== 'design' && (
            <div className="px-3 pt-3">
              <WorkflowCtaBanner
                nextRecommendedStep={workflow.nextRecommendedStep}
                stepStatuses={workflow.stepStatuses}
                currentStep="design"
                contextStats={designContextStats}
                onNavigateToStep={(step) => {
                  if (step === 'assign') void leaveTo(`/projekty/${id}/prirazeni`);
                  else if (step === 'summary') void leaveTo(`/projekty/${id}?tab=selection`);
                  else if (step === 'quote') void leaveTo(`/projekty/${id}?tab=quotes`);
                }}
                variant="compact"
              />
            </div>
          )}
          <div className="p-3">
            {!activeFloor?.floorplanImg ? (
              <div className={`bg-navy-800/60 border-2 border-dashed rounded-3xl p-10 text-center transition ${dropActive ? 'border-blue-400' : 'border-white/[0.12]'}`}>
                <div className="w-16 h-16 rounded-2xl bg-white/[0.06] mx-auto flex items-center justify-center mb-4">
                  <ImageIcon className="w-8 h-8 text-slate-400" />
                </div>
                {readOnly ? (
                  <>
                    <div className="text-lg font-extrabold text-white">Patro nemá podklad</div>
                    <div className="text-sm text-slate-500 mt-1">V původním návrhu k patru {activeFloor?.name ?? ''} není nahraný půdorys.</div>
                  </>
                ) : (
                  <>
                    <div className="text-lg font-extrabold text-white">Nahrajte půdorys</div>
                    <div className="text-sm text-slate-500 mt-1">
                      PDF nebo obrázek (PNG, JPG, WebP) pro {activeFloor?.name ?? 'toto patro'}. Soubor sem můžete i přetáhnout.
                    </div>
                    <button onClick={() => openImport()} className="mt-4 inline-flex items-center gap-2 bg-blue-600 text-white px-5 py-2.5 rounded-xl font-extrabold hover:bg-blue-700 transition">
                      <Upload className="w-4 h-4" /> Vybrat soubor
                    </button>
                    {activeFloorMarks > 0 && (
                      <div className="text-xs text-amber-300 mt-4">
                        Na patře {activeFloorMarks === 1 ? 'je' : activeFloorMarks < 5 ? 'jsou' : 'je'} {plural(activeFloorMarks, 'značka', 'značky', 'značek')}. Zobrazí se po nahrání podkladu.
                      </div>
                    )}
                  </>
                )}
              </div>
            ) : (
              <div
                style={baseImageSize && zoom !== 1 ? {
                  width: baseImageSize.w * zoom + 24,
                  height: baseImageSize.h * zoom + 24,
                } : undefined}
              >
              <div
                ref={canvasRef}
                className="relative inline-block"
                style={zoom !== 1 ? { transform: `scale(${zoom})`, transformOrigin: '0 0' } : undefined}
              >
                <img
                  ref={imgRef}
                  src={activeFloor.floorplanImg}
                  alt={`Půdorys ${activeFloor.name}`}
                  className="max-w-full h-auto rounded-2xl shadow border-2 border-white/10 select-none bg-white"
                  draggable={false}
                  onClick={handleCanvasClick}
                  onMouseMove={handleCanvasMouseMove}
                  onMouseLeave={() => { setSnappedMousePos(null); setSnapGuides([]); setGhostPos(null); }}
                  style={{ cursor: cursorForMode() }}
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    if (img.naturalWidth && img.naturalHeight) {
                      setCanvasAspectRatio(img.naturalWidth / img.naturalHeight);
                    }
                    requestAnimationFrame(() => {
                      setBaseImageSize({ w: img.clientWidth, h: img.clientHeight });
                    });
                  }}
                />

                <FloorplanCanvas
                  rooms={rooms}
                  cables={cables}
                  circuits={circuits}
                  dimensions={dimensions}
                  distributors={activeFloor?.distributors ?? []}
                  scale={activeFloor.scale}
                  roomLighting={roomLighting}
                  heatingSystems={heatingSystems}
                  showHeatingPipes={showHeatingPipes}
                  showGrid={showGrid}
                  visibleLayers={visibleLayers}
                  hiddenCircuitIds={hiddenCircuitIds}
                  isDrawingRoom={isDrawingRoom}
                  roomDrawingPoints={roomDrawingPoints}
                  isDrawingCable={isDrawingCable}
                  cableDrawingPoints={cableDrawingPoints}
                  activeCircuitId={activeCircuitId}
                  scaleTempPoints={scaleTempPoints}
                  dimTempPoints={dimTempPoints}
                  floorplanObjects={visibleFloorObjects}
                  products={products}
                  activeObjectId={null}
                  draggingObject={null}
                  canvasAspectRatio={canvasAspectRatio}
                  bathroomSymbols={bathroomSymbols}
                  snappedMousePos={snappedMousePos}
                  snapGuides={snapGuides}
                  walls={walls}
                  wallsActive={toolMode === 'wall'}
                  activeWallId={activeWallId}
                  isDrawingWall={toolMode === 'wall' && wallDrawingKind !== null}
                  wallDrawingPoints={wallDrawingPoints}
                  wallDrawingKind={wallDrawingKind ?? undefined}
                />

                <div className="absolute inset-0 pointer-events-none">
                  {rooms.map((room) => {
                    if (room.labelHidden) return null;
                    const c = polygonCentroid(room.points);
                    const dl = draggingLabel?.roomId === room.id ? draggingLabel : null;
                    const ox = dl ? dl.origOffX : (room.labelOffsetX ?? 0);
                    const oy = dl ? dl.origOffY : (room.labelOffsetY ?? 0);
                    const lx = c.x + ox;
                    const ly = c.y + oy;
                    return (
                      <div
                        key={`label-${room.id}`}
                        className="absolute pointer-events-auto flex items-center justify-center select-none"
                        style={{
                          left: `${lx * 100}%`,
                          top: `${ly * 100}%`,
                          transform: 'translate(-50%,-50%)',
                          cursor: readOnly ? 'default' : toolMode === 'pointer' ? (dl ? 'grabbing' : 'grab') : 'default',
                          zIndex: dl ? 60 : 2,
                          touchAction: 'none',
                        }}
                        onPointerDown={(e) => handleLabelPointerDown(e, room)}
                        onPointerMove={handleLabelPointerMove}
                        onPointerUp={handleLabelPointerUp}
                      >
                        <span
                          className="px-1 py-0.5 rounded bg-teal-500/10 text-teal-700 font-extrabold whitespace-nowrap"
                          style={{ fontSize: `${Math.max(8, (room.labelSize ?? 0.018) * 700)}px` }}
                        >
                          {room.name}
                        </span>
                      </div>
                    );
                  })}
                  {floorPins.map((pin) => {
                    const hasIcon = !!pin.placement.icon;
                    const circuitColor = pin.placement.circuitId ? circuits.find((c) => c.id === pin.placement.circuitId)?.color : undefined;
                    return (
                      <div
                        key={pin.placement.id}
                        className="absolute pointer-events-auto flex flex-col items-center"
                        title={pin.product.name}
                        style={{
                          left: `${pin.placement.x * 100}%`,
                          top: `${pin.placement.y * 100}%`,
                          transform: 'translate(-50%, -50%)',
                          zIndex: 1,
                        }}
                      >
                        <div
                          className="rounded-full shadow-lg ring-2 ring-white/90 relative"
                          style={{ backgroundColor: circuitColor ?? '#1e293b', width: pinSize, height: pinSize, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                        >
                          {hasIcon ? (
                            <span style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'visible' }}>
                              {renderPinIcon(pin.placement.icon, Math.round(pinSize * 0.75))}
                            </span>
                          ) : (
                            <span className="font-extrabold text-white leading-none" style={{ fontSize: Math.max(7, Math.round(pinSize * 0.3)) }}>{pin.label}</span>
                          )}
                        </div>
                        <div className="mt-0.5 bg-slate-900/90 backdrop-blur-sm px-1 py-px rounded font-extrabold text-white whitespace-nowrap leading-tight border border-slate-600/50" style={{ fontSize: Math.max(8, Math.round(pinSize * 0.28)) }}>
                          {pin.label}
                        </div>
                      </div>
                    );
                  })}
                  {currentFloorGroups.map((group) => {
                    const groupElements = currentFloorElements.filter((el) =>
                      group.slots.some((s) => s.element_id === el.id)
                    );
                    if (groupElements.length < 2) return null;
                    const isDraggingThisGroup = draggingGroup?.id === group.id;
                    let displayElements = groupElements;
                    if (isDraggingThisGroup && draggingGroup) {
                      displayElements = groupElements.map((el) => {
                        const offset = draggingGroup.elementOffsets.find((o) => o.id === el.id);
                        if (!offset) return el;
                        return { ...el, x: el.x, y: el.y };
                      });
                    }
                    const minX = Math.min(...displayElements.map((el) => el.x));
                    const maxX = Math.max(...displayElements.map((el) => el.x));
                    const minY = Math.min(...displayElements.map((el) => el.y));
                    const maxY = Math.max(...displayElements.map((el) => el.y));
                    const padding = 0.025;
                    const isActiveGroup = activeMountingGroupId === group.id;
                    return (
                      <div
                        key={`group-${group.id}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!isDraggingThisGroup && !readOnly) {
                            setActiveMountingGroupId(isActiveGroup ? null : group.id);
                          }
                        }}
                        onPointerDown={(e) => {
                          if (toolMode === 'pointer' && e.button === 0 && isActiveGroup) {
                            e.stopPropagation();
                            e.preventDefault();
                            (e.target as HTMLElement).setPointerCapture(e.pointerId);
                            const rect = canvasRef.current?.getBoundingClientRect();
                            if (!rect) return;
                            const startX = (e.clientX - rect.left) / rect.width;
                            const startY = (e.clientY - rect.top) / rect.height;
                            const elementOffsets = groupElements.map((el) => ({
                              id: el.id,
                              offsetX: el.x - startX,
                              offsetY: el.y - startY,
                            }));
                            setDraggingGroup({
                              id: group.id,
                              startX,
                              startY,
                              elementOffsets,
                            });
                          }
                        }}
                        onPointerMove={(e) => {
                          if (draggingGroup?.id === group.id && canvasRef.current) {
                            const rect = canvasRef.current.getBoundingClientRect();
                            const currentX = (e.clientX - rect.left) / rect.width;
                            const currentY = (e.clientY - rect.top) / rect.height;
                            const clampedX = Math.max(0, Math.min(1, currentX));
                            const clampedY = Math.max(0, Math.min(1, currentY));
                            setDraggingGroup((prev) => prev ? { ...prev, startX: clampedX, startY: clampedY } : null);
                          }
                        }}
                        onPointerUp={async () => {
                          if (draggingGroup?.id === group.id) {
                            for (const offset of draggingGroup.elementOffsets) {
                              const newX = Math.max(0, Math.min(1, draggingGroup.startX + offset.offsetX));
                              const newY = Math.max(0, Math.min(1, draggingGroup.startY + offset.offsetY));
                              await updateDesignElement(offset.id, { x: newX, y: newY });
                            }
                            setDraggingGroup(null);
                          }
                        }}
                        className={`absolute pointer-events-auto transition-all ${
                          isActiveGroup ? 'z-[5] cursor-move' : 'z-[1] cursor-pointer'
                        }`}
                        style={{
                          left: `${(minX - padding) * 100}%`,
                          top: `${(minY - padding) * 100}%`,
                          width: `${(maxX - minX + padding * 2) * 100}%`,
                          height: `${(maxY - minY + padding * 2) * 100}%`,
                        }}
                      >
                        <div
                          className={`w-full h-full rounded-xl border-2 transition-all ${
                            isActiveGroup
                              ? 'border-teal-400 bg-teal-500/15 border-solid shadow-lg shadow-teal-500/20'
                              : 'border-slate-400/40 bg-slate-500/5 border-dashed hover:border-teal-400/60 hover:bg-teal-500/5'
                          }`}
                        />
                        <div
                          className={`absolute -bottom-6 left-1/2 -translate-x-1/2 px-2 py-1 rounded-lg text-[10px] font-bold whitespace-nowrap flex items-center gap-1.5 shadow ${
                            isActiveGroup
                              ? 'bg-teal-600 text-white'
                              : 'bg-slate-800/90 text-slate-300'
                          }`}
                        >
                          <span>{group.frame_size}x</span>
                          <span className="opacity-70">{group.orientation === 'horizontal' ? 'H' : 'V'}</span>
                          {group.label && <span className="border-l border-white/20 pl-1.5">{group.label}</span>}
                        </div>
                        {isActiveGroup && (
                          <div className="absolute -top-3 left-1/2 -translate-x-1/2 flex items-center gap-2">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingMountingGroupId(group.id);
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-teal-500 text-white flex items-center gap-1.5 hover:bg-teal-600 transition shadow-lg text-[11px] font-bold"
                              title="Upravit rámeček"
                            >
                              <Pencil className="w-3 h-3" />
                              Upravit
                            </button>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDisbandGroup(group.id);
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-red-500/90 text-white flex items-center gap-1.5 hover:bg-red-600 transition shadow-lg text-[11px] font-bold"
                              title="Zrušit rámeček"
                            >
                              <X className="w-3 h-3" />
                              Zrušit
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {currentFloorElements.map((el) => {
                    const elType = getTypeById(el.element_type_id) ?? el.element_type;
                    if (!elType) return null;
                    const isActive = activeElementId === el.id;
                    const isSelected = selectedElementIds.has(el.id);
                    const isDrag = draggingElement?.id === el.id;
                    const elementGroup = getGroupForElement(el.id);
                    const isInDraggingGroup = draggingGroup && elementGroup?.id === draggingGroup.id;
                    let pos = { x: el.x, y: el.y };
                    if (isDrag && draggingElement) {
                      pos = { x: draggingElement.x, y: draggingElement.y };
                    } else if (isInDraggingGroup && draggingGroup) {
                      const offset = draggingGroup.elementOffsets.find((o) => o.id === el.id);
                      if (offset) {
                        pos = {
                          x: Math.max(0, Math.min(1, draggingGroup.startX + offset.offsetX)),
                          y: Math.max(0, Math.min(1, draggingGroup.startY + offset.offsetY)),
                        };
                      }
                    }
                    const symSize = schematicSymbolScale;
                    return (
                      <div
                        key={el.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!readOnly) handleElementSelect(el.id, e.shiftKey);
                        }}
                        onPointerDown={(e) => handleElementPointerDown(e, el)}
                        onPointerMove={handleElementPointerMove}
                        onPointerUp={() => { void handleElementPointerUp(); }}
                        className={`absolute ${toolMode === 'wall' ? 'pointer-events-none' : 'pointer-events-auto'} ${readOnly ? '' : isDrag ? 'cursor-grabbing' : toolMode === 'pointer' ? 'cursor-grab' : 'cursor-pointer'}`}
                        style={{
                          left: `${pos.x * 100}%`,
                          top: `${pos.y * 100}%`,
                          transform: `translate(-50%, -50%)`,
                          touchAction: 'none',
                          zIndex: isDrag ? 50 : isActive ? 10 : isSelected ? 8 : 2,
                        }}
                        title={`${elType.name}${el.quantity > 1 ? ` ×${el.quantity}` : ''}${elementGroup ? ' (v rámečku)' : ''}${readOnly ? '' : '\nShift+klik přidá do výběru, R otáčí, Delete maže'}`}
                      >
                        <div
                          className={`flex items-center justify-center transition-transform ${
                            isActive ? 'scale-125' : isSelected ? 'scale-110' : readOnly ? '' : 'hover:scale-110'
                          }`}
                          style={{
                            width: symSize,
                            height: symSize,
                            // Bílý lem drží značku čitelnou i na hustém výkresu.
                            filter: 'drop-shadow(0 0 1px #fff) drop-shadow(0 0 1px #fff)',
                          }}
                        >
                          <ElementTypeGlyph type={elType} size={symSize} color={markColor(elType.category)} rotation={el.rotation || 0} strokeWidth={MARK_STROKE} />
                        </div>
                        {el.quantity > 1 && (
                          <div
                            className="absolute -top-1.5 -right-1.5 flex items-center justify-center rounded-full bg-blue-600 text-white font-extrabold shadow-sm"
                            style={{ width: 14, height: 14, fontSize: 9 }}
                          >
                            {el.quantity}
                          </div>
                        )}
                        {isActive && (
                          <div className="absolute inset-0 ring-2 ring-blue-500 ring-offset-1 ring-offset-navy-900/50" style={{ width: symSize + 4, height: symSize + 4, left: -2, top: -2 }} />
                        )}
                        {isSelected && !isActive && (
                          <div className="absolute inset-0 ring-2 ring-teal-400 ring-offset-1 ring-offset-navy-900/50" style={{ width: symSize + 4, height: symSize + 4, left: -2, top: -2 }} />
                        )}
                        {siteMode && site.diff.changes.has(el.id) && (() => {
                          const change = site.diff.changes.get(el.id)!;
                          return (
                            <div
                              className={`absolute rounded-full pointer-events-none ${change === 'added' ? 'border-[2.5px] border-orange-500 bg-orange-400/20' : change === 'changed' ? 'border-[2.5px] border-dashed border-orange-500' : 'border-2 border-dotted border-orange-400'}`}
                              style={{ width: symSize + 10, height: symSize + 10, left: -5, top: -5 }}
                              title={change === 'added' ? 'Přidáno na stavbě' : change === 'changed' ? 'Změněno na stavbě' : 'Posunuto na stavbě'}
                            />
                          );
                        })()}
                        {(() => {
                          // Výška se u značky píše jen tehdy, když se liší od standardu projektu.
                          const discipline = disciplineOf(elType);
                          const height = mountingHeightOf(el.mounting_height, discipline, standardHeights);
                          const standard = mountingHeightOf(null, discipline, standardHeights).text;
                          const texts = [height.local && height.text !== standard ? height.text : '', el.note ?? ''].filter(Boolean);
                          if (texts.length === 0) return null;
                          return (
                            <div
                              className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-slate-900 text-[9px] font-bold"
                              style={{ top: symSize + 2 }}
                            >
                              {texts.join(' | ')}
                            </div>
                          );
                        })()}
                      </div>
                    );
                  })}
                  {siteMode && site.diff.removed.filter((el) => el.floor_id === activeFloor?.id).map((el) => {
                    const t = getTypeById(el.element_type_id);
                    return (
                      <div
                        key={`removed-${el.id}`}
                        className="absolute pointer-events-none opacity-60"
                        style={{ left: `${el.x * 100}%`, top: `${el.y * 100}%`, transform: 'translate(-50%, -50%)', zIndex: 1 }}
                        title={`Odebráno na stavbě: ${t?.name ?? 'značka'}`}
                      >
                        {t && <ElementTypeGlyph type={t} size={schematicSymbolScale} color="#ef4444" rotation={el.rotation || 0} strokeWidth={MARK_STROKE} />}
                        <div className="absolute inset-0 flex items-center justify-center"><div className="w-full h-[2.5px] bg-red-500 rotate-45" /></div>
                      </div>
                    );
                  })}
                  {siteMode && (
                    <SiteNotesLayer notes={siteNotes} activeId={activeSiteNoteId} onOpen={setActiveSiteNoteId} />
                  )}
                  {!readOnly && toolMode === 'place' && placingType && ghostPos && (
                    <div
                      className="absolute pointer-events-none opacity-60"
                      style={{ left: `${ghostPos.x * 100}%`, top: `${ghostPos.y * 100}%`, transform: 'translate(-50%, -50%)', zIndex: 60 }}
                    >
                      <ElementTypeGlyph type={placingType} size={schematicSymbolScale} color={markColor(placingType.category)} rotation={placementRotation(ghostPos)} strokeWidth={MARK_STROKE} />
                    </div>
                  )}
                  {rooms.map((room) => (room.doors ?? []).map((door) => {
                    const pts = room.points;
                    const isDrag = draggingDoor?.doorId === door.id;
                    let dx: number, dy: number;
                    if (isDrag) {
                      dx = draggingDoor.x;
                      dy = draggingDoor.y;
                    } else {
                      const a = pts[door.wallIndex];
                      const b = pts[(door.wallIndex + 1) % pts.length];
                      dx = a.x + (b.x - a.x) * door.position;
                      dy = a.y + (b.y - a.y) * door.position;
                    }
                    return (
                      <div
                        key={door.id}
                        onPointerDown={(e) => handleDoorPointerDown(e, room.id, door.id, dx, dy)}
                        onPointerMove={handleDoorPointerMove}
                        onPointerUp={handleDoorPointerUp}
                        className="absolute pointer-events-auto flex items-center justify-center"
                        style={{
                          left: `${dx * 100}%`,
                          top: `${dy * 100}%`,
                          transform: 'translate(-50%, -50%)',
                          touchAction: 'none',
                          zIndex: isDrag ? 50 : 2,
                          cursor: readOnly ? 'default' : isDrag ? 'grabbing' : (toolMode === 'pointer' || toolMode === 'room') ? 'grab' : 'default',
                        }}
                      >
                        <div className={`rounded-full flex items-center justify-center shadow ${isDrag ? 'ring-2 ring-amber-400' : 'ring-1 ring-white'}`}
                          style={{ width: 20, height: 20, backgroundColor: '#d97706' }}>
                          <DoorOpen className="w-3 h-3 text-white" />
                        </div>
                      </div>
                    );
                  }))}
                </div>
              </div>
              </div>
            )}
          </div>

          {activeFloor?.floorplanImg && (
            <div className="sticky bottom-3 left-3 z-30 flex items-end gap-2 pointer-events-none" style={{ marginTop: -40, paddingBottom: 8, paddingLeft: 12, paddingRight: 12 }}>
              <div className="pointer-events-auto flex items-center gap-1 bg-slate-900/85 backdrop-blur-sm rounded-xl shadow-lg border border-white/10 px-2 py-1.5 shrink-0">
                <button
                  onClick={() => setZoom(z => Math.max(0.25, +(z / 1.25).toFixed(2)))}
                  className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-300 hover:bg-white/[0.06] transition"
                  title="Oddálit"
                >
                  <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="5" y1="12" x2="19" y2="12"/></svg>
                </button>
                <button
                  onClick={() => setZoom(1)}
                  className="min-w-[44px] h-7 rounded-lg flex items-center justify-center text-xs font-extrabold text-slate-400 hover:bg-white/[0.06] transition tabular-nums"
                  title="Reset zoom"
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  onClick={() => setZoom(z => Math.min(4, +(z * 1.25).toFixed(2)))}
                  className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-300 hover:bg-white/[0.06] transition"
                  title="Přiblížit"
                >
                  <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                </button>
              </div>
              {totalMarks > 0 && (
                <div className="pointer-events-auto flex items-center gap-x-3 gap-y-0.5 flex-wrap bg-slate-900/85 backdrop-blur-sm rounded-xl shadow-lg border border-white/10 px-3 py-1.5 text-[11px] text-slate-300 min-w-0">
                  <span className="font-extrabold text-white">Celkem {plural(totalMarks, 'značka', 'značky', 'značek')}</span>
                  {floors.length > 1 && <span>toto patro <b className="text-white tabular-nums">{activeFloorMarks}</b></span>}
                  {disciplineTotals.map((d) => (
                    <span key={d.id}>{d.name} <b className="text-white tabular-nums">{d.count}</b></span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="w-80 xl:w-96 border-l bg-white/[0.06] overflow-hidden flex-col shrink-0 hidden md:flex">
          {!readOnly && toolContent && !showTabbedPanel ? (
            <div className="flex-1 flex flex-col min-h-0 overflow-y-auto">{toolContent}</div>
          ) : (
            <>
              {!readOnly && toolContent && <div className="shrink-0 border-b border-white/10">{toolContent}</div>}
              {panelBody}
            </>
          )}
        </div>
      </div>

      {mobileSidebarOpen && (
        <div className="fixed inset-0 z-[90] md:hidden flex">
          <div className="flex-1 bg-black/30" onClick={() => setMobileSidebarOpen(false)} />
          <div className="w-80 max-w-[90vw] bg-slate-900 overflow-hidden flex flex-col shadow-2xl animate-slide-in-right">
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 shrink-0">
              <span className="text-sm font-extrabold text-white">Panel</span>
              <button onClick={() => setMobileSidebarOpen(false)} className="p-1.5 rounded-lg hover:bg-white/[0.06] transition" title="Zavřít panel"><X className="w-4 h-4 text-slate-500" /></button>
            </div>
            {!readOnly && toolContent && !showTabbedPanel ? (
              <div className="flex-1 flex flex-col min-h-0 overflow-y-auto">{toolContent}</div>
            ) : (
              <>
                {!readOnly && toolContent && <div className="shrink-0 border-b border-white/10">{toolContent}</div>}
                {panelBody}
              </>
            )}
          </div>
        </div>
      )}

      {!readOnly && activeElementId && toolMode === 'pointer' && (() => {
        const el = designElements.find((item) => item.id === activeElementId);
        const elType = el ? getTypeById(el.element_type_id) ?? el.element_type : undefined;
        if (!el || !elType) return null;
        return (
          <SchematicElementDrawer
            element={el}
            elementType={elType}
            rooms={rooms}
            circuits={circuits}
            categoryColorMap={categoryColorMap}
            onUpdate={(updates) => updateElementWithUndo(el, updates)}
            onDelete={() => { void deleteElements([el.id]); }}
            onClose={() => setActiveElementId(null)}
            onAddCircuit={(name, color) => {
              project.addCircuit(activeFloorId, { id: crypto.randomUUID(), name, color, type: 'electric' });
            }}
            onDefaultsChange={setPlacementDefaults}
            standardHeight={mountingHeightOf(null, disciplineOf(elType), standardHeights).text}
          />
        );
      })()}

      {showStandards && (
        <DesignStandardsModal
          heights={standardHeights}
          wallKind={projectPricing.pricing.wallKind}
          onChange={(changes) => projectPricing.update(changes)}
          onClose={() => setShowStandards(false)}
        />
      )}

      {showFvDesigner && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-navy-800/60 rounded-3xl shadow-2xl w-full max-w-lg flex flex-col overflow-hidden" style={{ maxHeight: '95vh' }}>
            <div className="flex items-center justify-between px-5 py-3 border-b border-white/[0.06] shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-orange-500/20 flex items-center justify-center">
                  <Sun className="w-4 h-4 text-orange-600" />
                </div>
                <span className="text-sm font-extrabold text-white">FV Designer</span>
              </div>
              <button onClick={() => setShowFvDesigner(false)} className="p-2 rounded-xl text-slate-400 hover:text-slate-400 hover:bg-white/[0.06] transition">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto min-h-0">
              <FvSection
                projectId={id}
                projectAddress={project.meta.client}
                onExportToQuote={(_sections) => {
                  toast('FV sekce přidána do nabídky.', 'success');
                  setShowFvDesigner(false);
                }}
              />
            </div>
          </div>
        </div>
      )}

      <VersionHistoryDrawer<DesignVersion & VersionItem>
        open={versionDrawerOpen}
        onClose={() => setVersionDrawerOpen(false)}
        versions={versions as (DesignVersion & VersionItem)[]}
        loading={versionsLoading}
        onSaveVersion={handleSaveVersion}
        onRestore={(version) => { void handleRestoreVersion(version); }}
        saving={versionBusy}
        title="Historie verzí návrhu"
        renderSummary={(v) => {
          const floorCount = Array.isArray(v.floorplan_data) ? v.floorplan_data.length : 0;
          if (!isNewFormatVersion(v.selection_data)) {
            return <span className="text-[9px] font-extrabold text-amber-300">původní návrhář, nejde obnovit</span>;
          }
          const contents = snapshotContents(v.selection_data);
          return (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[9px] font-extrabold text-blue-400">
                {plural(contents.elements, 'značka', 'značky', 'značek')}
              </span>
              <span className="text-[9px] font-extrabold text-emerald-400">
                {plural(floorCount, 'patro', 'patra', 'pater')}
              </span>
              {contents.assignments !== null && (
                <span className="text-[9px] font-extrabold text-slate-400" title="Obnovou se vrátí i produkty, vícerámečky a nastavení výkazu">
                  včetně výkazu
                </span>
              )}
            </div>
          );
        }}
      />

      <FloorImportDialog
        open={importOpen}
        existingFloorCount={floors.length}
        firstPageName={activeFloor && !activeFloor.floorplanImg ? activeFloor.name : undefined}
        initialFiles={importFiles}
        onClose={() => { setImportOpen(false); setImportFiles(undefined); }}
        onImport={handleImportPages}
      />

      {bulkAssignDialog && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="bg-slate-900 border border-white/10 rounded-2xl p-6 w-full max-w-md mx-4 shadow-2xl">
            <h3 className="text-lg font-bold text-white mb-2">Hromadné přiřazení produktu</h3>
            <p className="text-sm text-slate-400 mb-4">
              {bulkAssignDialog.alreadyAssigned.length} z {bulkAssignDialog.elementIds.length} prvků
              již má přiřazený produkt. Jak chcete postupovat?
            </p>
            <div className="space-y-2">
              <button
                onClick={() => {
                  for (const elId of bulkAssignDialog.elementIds) {
                    assignProductToElement(elId, bulkAssignDialog.productId);
                  }
                  setBulkAssignDialog(null);
                }}
                className="w-full px-4 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-semibold transition"
              >
                Přepsat všechny
              </button>
              <button
                onClick={() => {
                  const unassigned = bulkAssignDialog.elementIds.filter(
                    elId => !bulkAssignDialog.alreadyAssigned.includes(elId)
                  );
                  for (const elId of unassigned) {
                    assignProductToElement(elId, bulkAssignDialog.productId);
                  }
                  setBulkAssignDialog(null);
                }}
                className="w-full px-4 py-3 bg-slate-700 hover:bg-slate-600 text-white rounded-xl font-semibold transition"
              >
                Ponechat již přiřazené ({bulkAssignDialog.elementIds.length - bulkAssignDialog.alreadyAssigned.length} nových)
              </button>
              <button
                onClick={() => setBulkAssignDialog(null)}
                className="w-full px-4 py-2 text-slate-400 hover:text-white transition text-sm"
              >
                Zrušit
              </button>
            </div>
          </div>
        </div>
      )}

      {selectedElementIds.size > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 animate-slide-up">
          <div className="bg-slate-900/95 backdrop-blur-sm rounded-2xl border border-white/10 shadow-2xl px-5 py-3 flex items-center gap-4">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-teal-500/20 flex items-center justify-center">
                <Layers className="w-4 h-4 text-teal-400" />
              </div>
              <div>
                <div className="text-sm font-bold text-white">
                  {selectedElementIds.size} vybráno
                </div>
                <div className="text-[10px] text-slate-400">
                  Shift+klik pro přidání
                </div>
              </div>
            </div>
            <div className="w-px h-8 bg-white/10" />
            <button
              onClick={() => setShowMountingGroupModal(true)}
              disabled={selectedElementIds.size < 2}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl font-bold text-sm transition ${
                selectedElementIds.size >= 2
                  ? 'bg-teal-600 text-white hover:bg-teal-700'
                  : 'bg-slate-700 text-slate-400 cursor-not-allowed'
              }`}
            >
              <Layers className="w-4 h-4" />
              Vytvořit rámeček
            </button>
            <button
              onClick={() => setSelectedElementIds(new Set())}
              className="p-2 rounded-lg hover:bg-white/[0.06] text-slate-400 hover:text-white transition"
              title="Zrušit výběr (Escape)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {showMountingGroupModal && (
        <MountingGroupModal
          selectedElements={currentFloorElements.filter((el) => selectedElementIds.has(el.id))}
          elementTypes={elementTypes}
          onConfirm={handleCreateMountingGroup}
          onCancel={() => setShowMountingGroupModal(false)}
        />
      )}

      {editingMountingGroupId && (() => {
        const editGroup = mountingGroups.find((g) => g.id === editingMountingGroupId);
        if (!editGroup) return null;
        const designSeriesProducts = products.filter((p) => p.kind === 'design_series');
        const colorOptions = productColors
          .map((pc) => ({ name: pc.name, hex: pc.hex_code }))
          .filter((c, i, arr) => arr.findIndex((x) => x.name === c.name) === i);

        return (
          <MountingGroupEditModal
            group={editGroup}
            elements={designElements}
            elementTypes={elementTypes}
            designSeriesProducts={designSeriesProducts}
            productColors={colorOptions}
            onUpdateGroup={async (params) => {
              const result = await updateMountingGroup(editGroup.id, params);
              if (result.error) {
                toast(`Chyba: ${result.error}`);
                return { error: result.error };
              }
              toast('Vícerámeček upraven');
              return {};
            }}
            onReorderSlot={async (slotId, newIndex) => {
              const slot = editGroup.slots.find((s) => s.id === slotId);
              if (!slot) return { error: 'Slot nenalezen' };
              const otherSlot = editGroup.slots.find((s) => s.slot_index === newIndex);
              if (!otherSlot) return { error: 'Cílový slot nenalezen' };

              await updateMountingSlot(slot.id, { elementId: otherSlot.element_id });
              await updateMountingSlot(otherSlot.id, { elementId: slot.element_id });
              return {};
            }}
            onRemoveElementFromSlot={async (slotIndex) => {
              const result = await removeElementFromSlot(editGroup.id, slotIndex);
              if (result.error) {
                toast(`Chyba: ${result.error}`);
                return { error: result.error };
              }
              return {};
            }}
            onDisbandGroup={async () => {
              const result = await disbandGroup(editGroup.id);
              if (result.error) {
                toast(`Chyba: ${result.error}`);
                return { error: result.error };
              }
              toast('Vícerámeček byl rozpuštěn');
              return {};
            }}
            onClose={() => setEditingMountingGroupId(null)}
          />
        );
      })()}
      {siteMode && id && (
        <>
          <SiteNoteSheet
            note={activeSiteNote}
            projectId={id}
            onChange={(note) => activeFloor && setFloorSiteNotes(activeFloor.id, (notes) => notes.map((n) => (n.id === note.id ? note : n)))}
            onDelete={(noteId) => {
              if (activeFloor) setFloorSiteNotes(activeFloor.id, (notes) => notes.filter((n) => n.id !== noteId));
              setActiveSiteNoteId(null);
            }}
            onClose={() => setActiveSiteNoteId(null)}
          />
          <SiteBaselineDialog
            open={site.status === 'needs-baseline' || site.status === 'error'}
            candidates={site.candidates}
            error={site.status === 'error' ? site.error : ''}
            onChoose={site.chooseBaseline}
            onFromCurrent={() => site.baselineFromCurrent(user?.id ?? null)}
            onClose={() => navigate(`/projekty/${id}?tab=execution`)}
          />
          <SiteSaveResultDialog
            result={siteSaveResult}
            onClose={() => setSiteSaveResult(null)}
            onOpenViceprace={() => void leaveTo(`/projekty/${id}?tab=viceprace`)}
          />
        </>
      )}
    </div>
  );
}

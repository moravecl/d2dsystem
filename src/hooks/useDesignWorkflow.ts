import { useMemo } from 'react';
import type { WorkflowStep } from '../components/editor/DesignWorkflowStepper';
import type { ProjectDesignElement, ProductAssignment } from '../types/designElements';
import type { Floor, Room } from './useProjectState';
import { resolveAssignmentForElement } from '../lib/assignmentResolver';

export interface WorkflowStepStatus {
  isComplete: boolean;
  isAvailable: boolean;
  isBlocked: boolean;
  warningCount: number;
  missingCount: number;
  helperText: string;
  ctaLabel: string;
}

export interface WorkflowWarning {
  type: 'incompatible' | 'missing_mapping' | 'no_room';
  elementId?: string;
  message: string;
  severity: 'warning' | 'error' | 'info';
}

export interface WorkflowBlocker {
  type: 'no_elements' | 'no_rooms' | 'critical_error';
  message: string;
}

export interface WorkflowState {
  currentStep: WorkflowStep;
  completedSteps: Set<WorkflowStep>;
  canProceed: Record<WorkflowStep, boolean>;
  unassignedCount: number;
  totalElementCount: number;
  assignedCount: number;
  inheritedCount: number;
  directCount: number;
  hasDesignContent: boolean;
  hasQuotes: boolean;
  nextRecommendedStep: WorkflowStep | null;
  blockers: WorkflowBlocker[];
  warnings: WorkflowWarning[];
  stepStatuses: Record<WorkflowStep, WorkflowStepStatus>;
}

interface UseDesignWorkflowParams {
  floors: Floor[];
  designElements: ProjectDesignElement[];
  assignments: ProductAssignment[];
  quotesCount: number;
  productKindMap?: Map<string, string>;
}

export function useDesignWorkflow({
  floors,
  designElements,
  assignments,
  quotesCount,
  productKindMap,
}: UseDesignWorkflowParams): WorkflowState {
  return useMemo(() => {
    const hasRooms = floors.some((f) =>
      f.rooms && f.rooms.length > 0
    );
    const hasPlacements = floors.some((f) =>
      f.rooms?.some((r: Room) => r.placements && r.placements.length > 0)
    );
    const hasSchematicElements = designElements.length > 0;
    const hasDesignContent = hasRooms || hasPlacements || hasSchematicElements;

    const totalElementCount = designElements.length;
    const warnings: WorkflowWarning[] = [];
    const blockers: WorkflowBlocker[] = [];

    let assignedCount = 0;
    let inheritedCount = 0;
    let directCount = 0;
    const elementsWithoutRoom: string[] = [];

    for (const el of designElements) {
      const resolved = resolveAssignmentForElement({
        elementId: el.id,
        elementTypeId: el.element_type_id,
        roomId: el.room_id,
        assignments,
        productKindMap,
      });

      if (resolved.effectiveProductId) {
        assignedCount++;
        if (resolved.inherited) {
          inheritedCount++;
        } else {
          directCount++;
        }
      }

      if (!el.room_id) {
        elementsWithoutRoom.push(el.id);
      }
    }

    // Pocet znacek bez vyslovneho prirazeni. Od faze 2 neni chybou: produkt
    // muze prijit z designove rady projektu nebo z vychoziho produktu znacky,
    // skutecny stav ukazuje az vykaz.
    const unassignedCount = totalElementCount - assignedCount;

    if (elementsWithoutRoom.length > 0) {
      warnings.push({
        type: 'no_room',
        message: `${elementsWithoutRoom.length} značek není v žádné místnosti`,
        severity: 'info',
      });
    }

    if (!hasSchematicElements && hasDesignContent) {
      blockers.push({
        type: 'no_elements',
        message: 'V půdorysu nejsou žádné značky',
      });
    }

    const hasQuotes = quotesCount > 0;

    const completedSteps = new Set<WorkflowStep>();
    if (hasSchematicElements) completedSteps.add('design');
    if (hasQuotes) {
      completedSteps.add('assign');
      completedSteps.add('summary');
      completedSteps.add('quote');
    }

    const canProceed: Record<WorkflowStep, boolean> = {
      design: true,
      assign: hasSchematicElements,
      summary: hasSchematicElements,
      quote: hasQuotes,
    };

    let currentStep: WorkflowStep = 'design';
    if (hasSchematicElements) currentStep = 'assign';
    if (hasQuotes) currentStep = 'quote';

    let nextRecommendedStep: WorkflowStep | null = null;
    if (!hasSchematicElements) nextRecommendedStep = 'design';
    else if (!hasQuotes) nextRecommendedStep = 'assign';

    const quotesLabel = `${quotesCount} ${quotesCount === 1 ? 'nabídka' : quotesCount < 5 ? 'nabídky' : 'nabídek'}`;

    const stepStatuses: Record<WorkflowStep, WorkflowStepStatus> = {
      design: {
        isComplete: completedSteps.has('design'),
        isAvailable: true,
        isBlocked: false,
        warningCount: elementsWithoutRoom.length,
        missingCount: 0,
        helperText: hasSchematicElements
          ? `${totalElementCount} značek v půdorysu`
          : 'Rozmístěte značky v půdorysu',
        ctaLabel: 'Otevřít půdorys',
      },
      assign: {
        isComplete: completedSteps.has('assign'),
        isAvailable: canProceed.assign,
        isBlocked: !hasSchematicElements,
        warningCount: 0,
        missingCount: 0,
        helperText: hasQuotes
          ? 'Výkaz lze upravit a vytvořit novou nabídku'
          : 'Vyberte produkty, zkontrolujte doplňky a vytvořte nabídku',
        ctaLabel: 'Výkaz a nabídka',
      },
      summary: {
        isComplete: completedSteps.has('summary'),
        isAvailable: canProceed.summary,
        isBlocked: !canProceed.summary,
        warningCount: 0,
        missingCount: 0,
        helperText: 'Souhrn pro zákazníka',
        ctaLabel: 'Zobrazit souhrn',
      },
      quote: {
        isComplete: completedSteps.has('quote'),
        isAvailable: canProceed.quote,
        isBlocked: false,
        warningCount: 0,
        missingCount: 0,
        helperText: hasQuotes ? quotesLabel : 'Nabídka vznikne z výkazu',
        ctaLabel: hasQuotes ? 'Zobrazit nabídky' : 'Výkaz a nabídka',
      },
    };

    return {
      currentStep,
      completedSteps,
      canProceed,
      unassignedCount,
      totalElementCount,
      assignedCount,
      inheritedCount,
      directCount,
      hasDesignContent,
      hasQuotes,
      nextRecommendedStep,
      blockers,
      warnings,
      stepStatuses,
    };
  }, [floors, designElements, assignments, quotesCount, productKindMap]);
}

import { useEffect } from 'react';
import { useCatalogData } from '../../hooks/useCatalogData';
import { useMaterials } from '../../hooks/useMaterials';
import { useHeatingSystems } from '../../hooks/useHeatingSystems';
import { useProjectDesignElements } from '../../hooks/useProjectDesignElements';
import { useProductAssignments } from '../../hooks/useProductAssignments';
import { useMountingGroups } from '../../hooks/useMountingGroups';
import { useDesignSeriesLinks } from '../../hooks/useDesignSeriesLinks';
import { useDesignElementTypes } from '../../hooks/useDesignElementTypes';

/**
 * Katalog a značky projektu pro záložku Výběr produktů a pro sestavení nabídky.
 * Je to přes dvacet dotazů včetně celého katalogu, proto se nenačítají
 * s detailem projektu, ale až ve chvíli, kdy je některá z těch obrazovek potřeba.
 */
export interface ProjectSelectionData {
  products: ReturnType<typeof useCatalogData>['products'];
  categories: ReturnType<typeof useCatalogData>['categories'];
  designModules: ReturnType<typeof useCatalogData>['designModules'];
  catalogLoading: boolean;
  materials: ReturnType<typeof useMaterials>['materials'];
  heatingSystems: ReturnType<typeof useHeatingSystems>['systems'];
  designElements: ReturnType<typeof useProjectDesignElements>['elements'];
  productAssignments: ReturnType<typeof useProductAssignments>['assignments'];
  productKindMap: ReturnType<typeof useProductAssignments>['productKindMap'];
  mountingGroups: ReturnType<typeof useMountingGroups>['groupsWithSlots'];
  designSeriesLinks: ReturnType<typeof useDesignSeriesLinks>['links'];
  elementTypes: ReturnType<typeof useDesignElementTypes>['types'];
  schematicDataLoading: boolean;
}

/** Stav před načtením: prázdné seznamy a příznaky „načítá se". */
export const EMPTY_SELECTION_DATA: ProjectSelectionData = {
  products: [],
  categories: [],
  designModules: [],
  catalogLoading: true,
  materials: [],
  heatingSystems: [],
  designElements: [],
  productAssignments: [],
  productKindMap: new Map(),
  mountingGroups: [],
  designSeriesLinks: [],
  elementTypes: [],
  schematicDataLoading: true,
};

interface Props {
  projectId: string;
  onChange: (data: ProjectSelectionData) => void;
}

/** Nic nevykresluje; po připojení načte data a průběžně je předává nahoru. */
export default function ProjectSelectionDataLoader({ projectId, onChange }: Props) {
  const { products, categories, designModules, loading: catalogLoading } = useCatalogData();
  const { materials, loading: materialsLoading } = useMaterials();
  const { systems: heatingSystems, loading: heatingLoading } = useHeatingSystems();

  const { elements: designElements, loading: designElementsLoading } = useProjectDesignElements(projectId);
  const { assignments: productAssignments, productKindMap, loading: assignmentsLoading } = useProductAssignments(projectId);
  const { groupsWithSlots: mountingGroups, loading: mountingGroupsLoading } = useMountingGroups(projectId);
  const { links: designSeriesLinks, loading: linksLoading } = useDesignSeriesLinks();
  const { types: elementTypes, loading: elementTypesLoading } = useDesignElementTypes();

  const schematicDataLoading = designElementsLoading || assignmentsLoading || mountingGroupsLoading || linksLoading || elementTypesLoading;
  // Nabídka se skládá i z materiálů a vytápění, proto se čeká na celý katalog.
  const allCatalogLoading = catalogLoading || materialsLoading || heatingLoading;

  useEffect(() => {
    onChange({
      products, categories, designModules, catalogLoading: allCatalogLoading,
      materials, heatingSystems,
      designElements, productAssignments, productKindMap, mountingGroups, designSeriesLinks, elementTypes,
      schematicDataLoading,
    });
  }, [
    onChange, products, categories, designModules, allCatalogLoading, materials, heatingSystems,
    designElements, productAssignments, productKindMap, mountingGroups, designSeriesLinks, elementTypes,
    schematicDataLoading,
  ]);

  return null;
}

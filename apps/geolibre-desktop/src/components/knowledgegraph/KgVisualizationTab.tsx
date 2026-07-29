import { useTranslation } from "react-i18next";
import { ColorField, Label, Select } from "@geolibre/ui";
import type { KGVisualization, KGNodeCategory } from "@geolibre/core";
import { DEFAULT_CATEGORY_COLORS } from "./types";

const CATEGORIES: KGNodeCategory[] = [
  "LOCATION", "ORGANIZATION", "PERSON", "TIME", "EVENT", "CONCEPT", "ARTIFACT",
];

const LAYOUTS: KGVisualization["layout"][] = [
  "force", "hierarchical", "geo", "circular",
];

interface KgVisualizationTabProps {
  visualization: KGVisualization;
  onChange: (v: KGVisualization) => void;
}

/**
 * Visualization tab: edit layout, display toggles, and per-category node colors.
 */
export function KgVisualizationTab({ visualization, onChange }: KgVisualizationTabProps) {
  const { t } = useTranslation();

  const nodeColors = visualization.nodeColors ?? {};
  const mergedColors = { ...DEFAULT_CATEGORY_COLORS, ...nodeColors };

  const handlePatch = (patch: Partial<KGVisualization>) => {
    onChange({ ...visualization, ...patch });
  };

  const handleColorChange = (category: string, color: string) => {
    const next = { ...nodeColors, [category]: color };
    onChange({ ...visualization, nodeColors: next });
  };

  return (
    <div className="space-y-4">
      {/* Layout */}
      <div className="space-y-1">
        <Label className="text-xs">{t("knowledgeGraph.visualization.layout")}</Label>
        <Select
          value={visualization.layout}
          onChange={(e) =>
            handlePatch({ layout: e.target.value as KGVisualization["layout"] })
          }
        >
          {LAYOUTS.map((layout) => (
            <option key={layout} value={layout}>
              {layout}
            </option>
          ))}
        </Select>
      </div>

      {/* Show geo nodes */}
      <label className="flex items-center gap-2 cursor-pointer">
        <input
          type="checkbox"
          checked={visualization.showGeoNodes}
          onChange={(e) => handlePatch({ showGeoNodes: e.target.checked })}
          className="h-4 w-4 rounded border-input"
        />
        <span className="text-xs">{t("knowledgeGraph.visualization.showGeoNodes")}</span>
      </label>

      {/* Edge width by confidence */}
      <label className="flex items-center gap-2 cursor-pointer">
        <input
          type="checkbox"
          checked={visualization.edgeWidthByConfidence}
          onChange={(e) => handlePatch({ edgeWidthByConfidence: e.target.checked })}
          className="h-4 w-4 rounded border-input"
        />
        <span className="text-xs">
          {t("knowledgeGraph.visualization.edgeWidthByConfidence")}
        </span>
      </label>

      {/* Node category colors */}
      <div className="space-y-2">
        <Label className="text-xs font-medium">
          {t("knowledgeGraph.visualization.nodeColors")}
        </Label>
        <div className="space-y-1.5">
          {CATEGORIES.map((cat) => (
            <div key={cat} className="flex items-center gap-2">
              <ColorField
                fill={false}
                aria-label={`${cat} color`}
                value={mergedColors[cat]}
                onChange={(color) => handleColorChange(cat, color)}
                className="h-6 w-8 cursor-pointer p-0.5"
                buttonClassName="h-5 w-5"
              />
              <span className="text-xs">{cat}</span>
            </div>
          ))}
        </div>
      </div>

      {/* POI Highlight */}
      <div className="space-y-2">
        <Label className="text-xs font-medium">
          {t("knowledgeGraph.visualization.poiHighlight")}
        </Label>
        <div className="space-y-1.5">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={visualization.poiHighlight.highlightNodes}
              onChange={(e) =>
                handlePatch({
                  poiHighlight: {
                    ...visualization.poiHighlight,
                    highlightNodes: e.target.checked,
                  },
                })
              }
              className="h-4 w-4 rounded border-input"
            />
            <span className="text-xs">
              {t("knowledgeGraph.visualization.highlightNodes")}
            </span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={visualization.poiHighlight.highlightEdges}
              onChange={(e) =>
                handlePatch({
                  poiHighlight: {
                    ...visualization.poiHighlight,
                    highlightEdges: e.target.checked,
                  },
                })
              }
              className="h-4 w-4 rounded border-input"
            />
            <span className="text-xs">
              {t("knowledgeGraph.visualization.highlightEdges")}
            </span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={visualization.poiHighlight.highlightBlocks}
              onChange={(e) =>
                handlePatch({
                  poiHighlight: {
                    ...visualization.poiHighlight,
                    highlightBlocks: e.target.checked,
                  },
                })
              }
              className="h-4 w-4 rounded border-input"
            />
            <span className="text-xs">
              {t("knowledgeGraph.visualization.highlightBlocks")}
            </span>
          </label>
        </div>
      </div>
    </div>
  );
}

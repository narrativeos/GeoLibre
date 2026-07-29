import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Button,
  Input,
  Label,
  ScrollArea,
  Select,
} from "@geolibre/ui";
import { Plus, Trash2, ChevronDown, ChevronUp, MapPin } from "lucide-react";
import type { KGNode, KGNodeCategory, KnowledgeGraph } from "@geolibre/core";
import { DEFAULT_CATEGORY_COLORS } from "./types";
import type { MapController } from "@geolibre/map";

const CATEGORIES: KGNodeCategory[] = [
  "LOCATION", "ORGANIZATION", "PERSON", "TIME", "EVENT", "CONCEPT", "ARTIFACT",
];

interface KgNodesTabProps {
  draft: KnowledgeGraph;
  onChange: (patch: Partial<KnowledgeGraph>) => void;
  mapControllerRef: React.RefObject<MapController | null>;
  /** Open the geoRef editor for a node. */
  onEditGeoRefs: (nodeId: string) => void;
}

function createNodeId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `node-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
}

/**
 * Nodes tab: manage knowledge graph nodes with inline editing.
 */
export function KgNodesTab({ draft, onChange, mapControllerRef, onEditGeoRefs }: KgNodesTabProps) {
  const { t } = useTranslation();
  const customColors = draft.visualization?.nodeColors;
  const colors = { ...DEFAULT_CATEGORY_COLORS, ...customColors };

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editingNew, setEditingNew] = useState(false);

  const nodesByCategory = useMemo(() => {
    const groups: Record<string, KGNode[]> = {};
    for (const node of draft.nodes) {
      if (!groups[node.category]) groups[node.category] = [];
      groups[node.category].push(node);
    }
    for (const cat of Object.keys(groups)) {
      groups[cat].sort((a, b) => b.frequency - a.frequency);
    }
    return groups;
  }, [draft.nodes]);

  // Track category collapse state
  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(new Set());
  const toggleCategory = useCallback((cat: string) => {
    setCollapsedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  }, []);

  const handleAddNode = useCallback(() => {
    setEditingNew(true);
  }, []);

  const handleSaveNode = useCallback(
    (data: KGNode | Partial<KGNode>) => {
      const nodeData = data as KGNode;
      if (nodeData.id && !draft.nodes.find((n) => n.id === nodeData.id)) {
        // Creating new node
        onChange({ nodes: [...draft.nodes, nodeData] });
        setEditingNew(false);
      } else if (nodeData.id) {
        // Editing existing node
        const updated = draft.nodes.map((n) =>
          n.id === nodeData.id ? { ...n, ...data } : n,
        );
        onChange({ nodes: updated });
      }
    },
    [draft.nodes, onChange],
  );

  const handleCancelNew = useCallback(() => {
    setEditingNew(false);
  }, []);

  const handleRemoveNode = useCallback(
    (nodeId: string, label: string) => {
      if (!window.confirm(t("knowledgeGraph.nodes.removeConfirm", { label }))) return;
      const updated = draft.nodes.filter((n) => n.id !== nodeId);
      // Also remove edges that reference this node
      const updatedEdges = draft.edges.filter(
        (e) => e.sourceId !== nodeId && e.targetId !== nodeId,
      );
      onChange({ nodes: updated, edges: updatedEdges });
    },
    [draft, onChange, t],
  );

  const handleFlyTo = useCallback(
    (node: KGNode) => {
      if (node.geoRefs?.[0]?.location) {
        const loc = node.geoRefs[0].location;
        mapControllerRef.current?.flyTo({
          center: [loc.lng, loc.lat],
          zoom: 14,
        });
      }
    },
    [mapControllerRef],
  );

  const sortedCategories = useMemo(
    () => Object.keys(nodesByCategory).sort(),
    [nodesByCategory],
  );

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-xs text-muted-foreground">
          {draft.nodes.length} {t("knowledgeGraph.common.nodes")}
        </span>
        <Button size="sm" variant="outline" onClick={handleAddNode}>
          <Plus className="h-3.5 w-3.5 me-1" />
          <span>{t("knowledgeGraph.nodes.add")}</span>
        </Button>
      </div>

      <ScrollArea className="max-h-[50vh]">
        {/* New node form */}
        {editingNew && (
          <NodeEditForm
            mode="new"
            onSave={handleSaveNode}
            onCancel={handleCancelNew}
          />
        )}

        {draft.nodes.length === 0 && !editingNew && (
          <div className="text-xs text-muted-foreground py-4 text-center">
            {t("knowledgeGraph.nodes.empty")}
          </div>
        )}

        {/* Nodes by category */}
        {sortedCategories.map((category) => {
          const nodes = nodesByCategory[category];
          const isCollapsed = collapsedCategories.has(category);
          return (
            <div key={category} className="mb-3">
              <button
                type="button"
                className="flex items-center gap-2 w-full text-left py-1 hover:bg-muted/50 rounded px-1"
                onClick={() => toggleCategory(category)}
              >
                {isCollapsed ? (
                  <ChevronDown className="h-3 w-3 shrink-0" />
                ) : (
                  <ChevronUp className="h-3 w-3 shrink-0" />
                )}
                <span
                  className="inline-block w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: colors[category] || "#888" }}
                />
                <span className="text-xs font-medium">
                  {category} ({nodes.length})
                </span>
              </button>

              {!isCollapsed && (
                <div className="space-y-1 ms-6 mt-1">
                  {nodes.map((node) => (
                    <div key={node.id}>
                      {expandedId === node.id ? (
                        <NodeEditForm
                          mode="edit"
                          node={node}
                          onSave={(patch) => {
                            handleSaveNode(patch);
                            setExpandedId(null);
                          }}
                          onCancel={() => setExpandedId(null)}
                        />
                      ) : (
                        <div className="flex items-center justify-between py-0.5 px-1 rounded hover:bg-muted/50 group">
                          <button
                            type="button"
                            className="text-xs text-left flex-1 truncate"
                            onClick={() => setExpandedId(node.id)}
                          >
                            <span className="font-medium">{node.label}</span>
                            <span className="text-muted-foreground ms-1">
                              ({node.frequency})
                            </span>
                          </button>
                          <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                            {node.geoRefs && node.geoRefs.length > 0 && (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-5 px-1"
                                onClick={() => onEditGeoRefs(node.id)}
                              >
                                <MapPin className="h-3 w-3" />
                              </Button>
                            )}
                            {node.geoRefs?.[0]?.location && (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-5 px-1"
                                onClick={() => handleFlyTo(node)}
                              >
                                🎯
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-5 px-1 text-destructive hover:text-destructive"
                              onClick={() => handleRemoveNode(node.id, node.label)}
                            >
                              <Trash2 className="h-3 w-3" />
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </ScrollArea>
    </div>
  );
}

/** Inline form for creating or editing a node. */
function NodeEditForm({
  mode,
  node,
  onSave,
  onCancel,
}: {
  mode: "new" | "edit";
  node?: KGNode;
  onSave: (data: KGNode | Partial<KGNode>) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [label, setLabel] = useState(node?.label ?? "");
  const [category, setCategory] = useState<KGNodeCategory>(node?.category ?? "CONCEPT");
  const [frequency, setFrequency] = useState(String(node?.frequency ?? 1));

  const handleSubmit = useCallback(() => {
    const normalized = label.toLowerCase().replace(/\s+/g, " ").trim();
    const freq = Math.max(0, parseInt(frequency, 10) || 0);
    if (mode === "new") {
      onSave({
        id: createNodeId(),
        label: label.trim(),
        normalized,
        category,
        frequency: freq,
        mentions: [],
      } as KGNode);
    } else {
      onSave({
        label: label.trim(),
        normalized,
        category,
        frequency: freq,
      });
    }
  }, [mode, label, category, frequency, onSave]);

  const addLabel = t("knowledgeGraph.common.add");
  const saveLabel = t("knowledgeGraph.common.save");
  const submitLabel = mode === "new" ? addLabel : saveLabel;

  return (
    <div className="space-y-2 p-2 border rounded bg-muted/30">
      <div className="space-y-1">
        <Label className="text-[10px]">{t("knowledgeGraph.nodes.field.label")}</Label>
        <Input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder={t("knowledgeGraph.nodes.labelPlaceholder")}
          className="h-7 text-xs"
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label className="text-[10px]">{t("knowledgeGraph.nodes.field.category")}</Label>
          <Select
            value={category}
            onChange={(e) => setCategory(e.target.value as KGNodeCategory)}
          >
            {CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-[10px]">{t("knowledgeGraph.nodes.field.frequency")}</Label>
          <Input
            type="number"
            min={0}
            value={frequency}
            onChange={(e) => setFrequency(e.target.value)}
            className="h-7 text-xs"
          />
        </div>
      </div>
      <div className="flex justify-end gap-1">
        <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={onCancel}>
          {t("knowledgeGraph.common.cancel")}
        </Button>
        <Button
          size="sm"
          className="h-6 text-xs"
          onClick={handleSubmit}
          disabled={!label.trim()}
        >
          {submitLabel}
        </Button>
      </div>
    </div>
  );
}

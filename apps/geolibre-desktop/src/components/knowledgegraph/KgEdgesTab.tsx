import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Button,
  Input,
  Label,
  ScrollArea,
  Select,
  Slider,
} from "@geolibre/ui";
import { Plus, Trash2, ChevronDown, ChevronUp } from "lucide-react";
import type { KGEdge, KGEdgeType, KnowledgeGraph, KGNode } from "@geolibre/core";

const EDGE_TYPES: KGEdgeType[] = [
  "SEMANTIC", "AGENT", "PATIENT", "LOCATION_AT", "TIME_AT", "MODIFIER", "COORDINATION",
];

interface KgEdgesTabProps {
  draft: KnowledgeGraph;
  onChange: (patch: Partial<KnowledgeGraph>) => void;
  /** Open the edge builder dialog to create a new edge. */
  onAddEdge: () => void;
}

/**
 * Edges tab: list, edit, and remove knowledge graph edges.
 * The "Add Edge" button opens the KgEdgeBuilder dialog externally.
 */
export function KgEdgesTab({ draft, onChange, onAddEdge }: KgEdgesTabProps) {
  const { t } = useTranslation();

  const [filterSourceId, setFilterSourceId] = useState<string>("");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const nodeMap = useMemo(() => {
    const map = new Map<string, KGNode>();
    for (const node of draft.nodes) {
      map.set(node.id, node);
    }
    return map;
  }, [draft.nodes]);

  const filteredEdges = useMemo(() => {
    if (!filterSourceId) return draft.edges;
    return draft.edges.filter((e) => e.sourceId === filterSourceId);
  }, [draft.edges, filterSourceId]);

  const handleUpdateEdge = useCallback(
    (edgeId: string, patch: Partial<KGEdge>) => {
      const updated = draft.edges.map((e) =>
        e.id === edgeId ? { ...e, ...patch } : e,
      );
      onChange({ edges: updated });
      setExpandedId(null);
    },
    [draft.edges, onChange],
  );

  const handleRemoveEdge = useCallback(
    (edgeId: string, label: string) => {
      if (!window.confirm(t("knowledgeGraph.edges.removeConfirm", { label }))) return;
      onChange({ edges: draft.edges.filter((e) => e.id !== edgeId) });
    },
    [draft, onChange, t],
  );

  const nodeLabel = useCallback(
    (nodeId: string) => nodeMap.get(nodeId)?.label ?? nodeId.slice(0, 8) + "...",
    [nodeMap],
  );

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <Label className="text-[10px] shrink-0">
            {t("knowledgeGraph.edges.filterBySource")}
          </Label>
          <Select
            value={filterSourceId}
            onChange={(e) => setFilterSourceId(e.target.value)}
          >
            <option value="">{t("knowledgeGraph.edges.allNodes")}</option>
            {draft.nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.label}
              </option>
            ))}
          </Select>
        </div>
        <Button size="sm" variant="outline" onClick={onAddEdge}>
          <Plus className="h-3.5 w-3.5 me-1" />
          {t("knowledgeGraph.edges.add")}
        </Button>
      </div>

      <div className="text-xs text-muted-foreground">
        {filteredEdges.length} / {draft.edges.length} {t("knowledgeGraph.common.edges")}
      </div>

      <ScrollArea className="max-h-[50vh]">
        {filteredEdges.length === 0 ? (
          <div className="text-xs text-muted-foreground py-4 text-center">
            {t("knowledgeGraph.edges.empty")}
          </div>
        ) : (
          <div className="space-y-1">
            {filteredEdges.map((edge) => (
              <div key={edge.id}>
                {expandedId === edge.id ? (
                  <EdgeEditForm
                    edge={edge}
                    onSave={(patch) => handleUpdateEdge(edge.id, patch)}
                    onCancel={() => setExpandedId(null)}
                  />
                ) : (
                  <div
                    className="flex items-center justify-between py-1 px-2 rounded hover:bg-muted/50 group cursor-pointer"
                    role="button"
                    tabIndex={0}
                    onClick={() => setExpandedId(edge.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setExpandedId(edge.id);
                      }
                    }}
                  >
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <span className="text-xs font-medium truncate">
                        {nodeLabel(edge.sourceId)}
                      </span>
                      <span className="text-[10px] text-muted-foreground shrink-0">
                        → {edge.type}
                      </span>
                      <span className="text-xs truncate">
                        {nodeLabel(edge.targetId)}
                      </span>
                    </div>
                    <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                      <span className="text-[10px] text-muted-foreground">
                        {Math.round(edge.confidence * 100)}%
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-5 px-1 text-destructive hover:text-destructive"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemoveEdge(edge.id, edge.label);
                        }}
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
      </ScrollArea>
    </div>
  );
}

/** Inline form for editing an existing edge. */
function EdgeEditForm({
  edge,
  onSave,
  onCancel,
}: {
  edge: KGEdge;
  onSave: (patch: Partial<KGEdge>) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [type, setType] = useState<KGEdgeType>(edge.type);
  const [label, setLabel] = useState(edge.label);
  const [predicateVerb, setPredicateVerb] = useState(edge.predicateVerb ?? "");
  const [confidence, setConfidence] = useState(edge.confidence);

  const confidenceLabel = t("knowledgeGraph.edges.field.confidence");

  return (
    <div className="space-y-2 p-2 border rounded bg-muted/30">
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label className="text-[10px]">{t("knowledgeGraph.edges.field.type")}</Label>
          <Select
            value={type}
            onChange={(e) => setType(e.target.value as KGEdgeType)}
          >
            {EDGE_TYPES.map((et) => (
              <option key={et} value={et}>
                {et}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-[10px]">{t("knowledgeGraph.edges.field.predicateVerb")}</Label>
          <Input
            value={predicateVerb}
            onChange={(e) => setPredicateVerb(e.target.value)}
            className="h-7 text-xs"
          />
        </div>
      </div>
      <div className="space-y-1">
        <Label className="text-[10px]">{t("knowledgeGraph.edges.field.label")}</Label>
        <Input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          className="h-7 text-xs"
        />
      </div>
      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <Label className="text-[10px]">{t("knowledgeGraph.edges.field.confidence")}</Label>
          <span className="text-[10px] text-muted-foreground">
            {Math.round(confidence * 100)}%
          </span>
        </div>
        <Slider
          aria-label={confidenceLabel}
          min={0}
          max={1}
          step={0.01}
          value={[confidence]}
          onValueChange={([v]) => setConfidence(v)}
        />
      </div>
      <div className="flex justify-end gap-1">
        <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={onCancel}>
          {t("knowledgeGraph.common.cancel")}
        </Button>
        <Button
          size="sm"
          className="h-6 text-xs"
          onClick={() => onSave({ type, label, predicateVerb: predicateVerb || undefined, confidence })}
        >
          {t("knowledgeGraph.common.save")}
        </Button>
      </div>
    </div>
  );
}

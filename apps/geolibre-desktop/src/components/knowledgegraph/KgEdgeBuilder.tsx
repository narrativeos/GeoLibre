import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  ScrollArea,
  Select,
  Slider,
} from "@geolibre/ui";
import { ArrowRight } from "lucide-react";
import type { KGEdge, KGEdgeType, KGNode } from "@geolibre/core";

const EDGE_TYPES: KGEdgeType[] = [
  "SEMANTIC", "AGENT", "PATIENT", "LOCATION_AT", "TIME_AT", "MODIFIER", "COORDINATION",
];

interface KgEdgeBuilderProps {
  open: boolean;
  onClose: () => void;
  nodes: KGNode[];
  onCreate: (edge: KGEdge) => void;
}

function createEdgeId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `edge-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
}

/**
 * Dialog for building a new edge by selecting source and target nodes
 * from two lists, then filling in edge details.
 */
export function KgEdgeBuilder({ open, onClose, nodes, onCreate }: KgEdgeBuilderProps) {
  const { t } = useTranslation();

  const [sourceId, setSourceId] = useState<string>("");
  const [targetId, setTargetId] = useState<string>("");
  const [type, setType] = useState<KGEdgeType>("SEMANTIC");
  const [label, setLabel] = useState("");
  const [predicateVerb, setPredicateVerb] = useState("");
  const [confidence, setConfidence] = useState(0.5);

  // Sort nodes alphabetically for list display
  const sortedNodes = useMemo(
    () => [...nodes].sort((a, b) => a.label.localeCompare(b.label)),
    [nodes],
  );

  const sourceNode = useMemo(
    () => nodes.find((n) => n.id === sourceId),
    [nodes, sourceId],
  );
  const targetNode = useMemo(
    () => nodes.find((n) => n.id === targetId),
    [nodes, targetId],
  );

  const handleCreate = useCallback(() => {
    if (!sourceId || !targetId) return;
    onCreate({
      id: createEdgeId(),
      sourceId,
      targetId,
      type,
      label: label || `${type}: ${sourceNode?.label ?? "?"} → ${targetNode?.label ?? "?"}`,
      predicateVerb: predicateVerb || undefined,
      confidence,
      provenance: {
        blockId: "",
        evidence: "",
        source: "manual",
        confidence: 1,
      },
    });
    // Reset form
    setSourceId("");
    setTargetId("");
    setType("SEMANTIC");
    setLabel("");
    setPredicateVerb("");
    setConfidence(0.5);
    onClose();
  }, [
    sourceId, targetId, type, label, predicateVerb, confidence,
    sourceNode, targetNode, onCreate, onClose,
  ]);

  const handleClose = useCallback(() => {
    setSourceId("");
    setTargetId("");
    onClose();
  }, [onClose]);

  const isValid = sourceId && targetId && sourceId !== targetId;

  return (
    <Dialog open={open} onOpenChange={(v) => !v && handleClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-sm">
            {t("knowledgeGraph.edges.edgeBuilder.title")}
          </DialogTitle>
          <DialogDescription>
            {t("knowledgeGraph.edges.edgeBuilder.description")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Node selection: two-column layout */}
          <div className="grid grid-cols-2 gap-3">
            {/* Source nodes */}
            <div className="space-y-1">
              <Label className="text-[10px] font-medium">
                {t("knowledgeGraph.edges.field.source")}
              </Label>
              <div className="text-[10px] text-muted-foreground mb-1">
                {t("knowledgeGraph.edges.edgeBuilder.sourceHint")}
              </div>
              <ScrollArea className="h-[200px] border rounded">
                {sortedNodes.map((node) => (
                  <button
                    key={node.id}
                    type="button"
                    className={`w-full text-start px-2 py-1 text-xs hover:bg-muted transition-colors ${
                      sourceId === node.id
                        ? "bg-primary/10 border-l-2 border-primary font-medium"
                        : targetId === node.id
                          ? "opacity-50"
                          : ""
                    }`}
                    onClick={() => setSourceId(node.id)}
                  >
                    {node.label}
                    <span className="text-[10px] text-muted-foreground ms-1">
                      ({node.category})
                    </span>
                  </button>
                ))}
              </ScrollArea>
            </div>

            {/* Target nodes */}
            <div className="space-y-1">
              <Label className="text-[10px] font-medium">
                {t("knowledgeGraph.edges.field.target")}
              </Label>
              <div className="text-[10px] text-muted-foreground mb-1">
                {t("knowledgeGraph.edges.edgeBuilder.targetHint")}
              </div>
              <ScrollArea className="h-[200px] border rounded">
                {sortedNodes.map((node) => (
                  <button
                    key={node.id}
                    type="button"
                    className={`w-full text-start px-2 py-1 text-xs hover:bg-muted transition-colors ${
                      targetId === node.id
                        ? "bg-primary/10 border-l-2 border-primary font-medium"
                        : sourceId === node.id
                          ? "opacity-50"
                          : ""
                    }`}
                    onClick={() => setTargetId(node.id)}
                  >
                    {node.label}
                    <span className="text-[10px] text-muted-foreground ms-1">
                      ({node.category})
                    </span>
                  </button>
                ))}
              </ScrollArea>
            </div>
          </div>

          {/* Preview */}
          <div className="flex items-center justify-center gap-2 p-2 border rounded bg-muted/30">
            {sourceNode ? (
              <span className="text-xs font-medium">{sourceNode.label}</span>
            ) : (
              <span className="text-xs text-muted-foreground">
                {t("knowledgeGraph.edges.edgeBuilder.noSource")}
              </span>
            )}
            <ArrowRight className="h-4 w-4 text-muted-foreground" />
            {targetNode ? (
              <span className="text-xs font-medium">{targetNode.label}</span>
            ) : (
              <span className="text-xs text-muted-foreground">
                {t("knowledgeGraph.edges.edgeBuilder.noTarget")}
              </span>
            )}
          </div>

          {/* Edge details */}
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label className="text-[10px]">
                  {t("knowledgeGraph.edges.field.type")}
                </Label>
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
                <Label className="text-[10px]">
                  {t("knowledgeGraph.edges.field.predicateVerb")}
                </Label>
                <Input
                  value={predicateVerb}
                  onChange={(e) => setPredicateVerb(e.target.value)}
                  className="h-7 text-xs"
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-[10px]">
                {t("knowledgeGraph.edges.field.label")}
              </Label>
              <Input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                className="h-7 text-xs"
                placeholder={`${type}: ${sourceNode?.label ?? "?"} → ${targetNode?.label ?? "?"}`}
              />
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <Label className="text-[10px]">
                  {t("knowledgeGraph.edges.field.confidence")}
                </Label>
                <span className="text-[10px] text-muted-foreground">
                  {Math.round(confidence * 100)}%
                </span>
              </div>
              <Slider
                aria-label={t("knowledgeGraph.edges.field.confidence")}
                min={0}
                max={1}
                step={0.01}
                value={[confidence]}
                onValueChange={([v]) => setConfidence(v)}
              />
            </div>
          </div>

          {/* Actions */}
          <div className="flex justify-end gap-2 pt-2 border-t">
            <Button variant="outline" size="sm" onClick={handleClose}>
              {t("knowledgeGraph.common.cancel")}
            </Button>
            <Button size="sm" onClick={handleCreate} disabled={!isValid}>
              {t("knowledgeGraph.edges.edgeBuilder.confirm")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  DEFAULT_KNOWLEDGE_GRAPH,
  parseKnowledgeGraphJson,
  serializeKnowledgeGraphJson,
  useAppStore,
  type KGEdge,
  type KGGeoRef,
  type KGVisualization,
  type KnowledgeGraph,
} from "@geolibre/core";
import type { MapController } from "@geolibre/map";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  ScrollArea,
  Separator,
} from "@geolibre/ui";
import { Download, Network, RotateCcw, Upload } from "lucide-react";
import { KgMetadataTab } from "./KgMetadataTab";
import { KgNodesTab } from "./KgNodesTab";
import { KgEdgesTab } from "./KgEdgesTab";
import { KgVisualizationTab } from "./KgVisualizationTab";
import { KgGeoRefEditor } from "./KgGeoRefEditor";
import { KgEdgeBuilder } from "./KgEdgeBuilder";
import { KG_EDITOR_TABS, type KgEditorTab } from "./types";
import { saveTextFileWithFallback } from "../../lib/tauri-io";

interface KnowledgeGraphEditorProps {
  mapControllerRef: React.RefObject<MapController | null>;
}

/**
 * Tabbed knowledge graph editor dialog opened from the Project menu.
 *
 * Tabs: Overview (metadata), Nodes (CRUD), Edges (CRUD + builder),
 *        Visualization (layout, colors, POI highlight).
 *
 * Maintains a local draft copy; Save writes to the store and marks isDirty.
 * Reset reverts to the store's current value.
 */
export function KnowledgeGraphEditor({ mapControllerRef }: KnowledgeGraphEditorProps) {
  const { t } = useTranslation();
  const open = useAppStore((s) => s.ui.knowledgegraphEditorOpen);
  const setOpen = useAppStore((s) => s.setKnowledgegraphEditorOpen);
  const stored = useAppStore((s) => s.knowledgegraph);
  const setKnowledgegraph = useAppStore((s) => s.setKnowledgegraph);

  const [activeTab, setActiveTab] = useState<KgEditorTab>("overview");
  const [draft, setDraft] = useState<KnowledgeGraph>(
    stored ?? { ...DEFAULT_KNOWLEDGE_GRAPH },
  );

  // Sub-dialog state
  const [geoRefNodeId, setGeoRefNodeId] = useState<string | null>(null);
  const [edgeBuilderOpen, setEdgeBuilderOpen] = useState(false);

  // Import/export state
  const [importError, setImportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleImportFile = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      setImportError(null);
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file) return;
      try {
        const text = await file.text();
        const imported = parseKnowledgeGraphJson(text);
        setDraft(structuredClone(imported));
        setGeoRefNodeId(null);
        setEdgeBuilderOpen(false);
      } catch (error) {
        setImportError(error instanceof Error ? error.message : String(error));
      }
    },
    [],
  );

  const handleExport = useCallback(async () => {
    try {
      const content = serializeKnowledgeGraphJson(draft);
      await saveTextFileWithFallback(content, {
        defaultName: (draft.title || "knowledge-graph") + ".json",
        filters: [{ name: "JSON", extensions: ["json"] }],
        browserTypes: [
          {
            description: "JSON",
            accept: { "application/json": [".json"] },
          },
        ],
        mimeType: "application/json",
      });
    } catch (error) {
      setImportError(error instanceof Error ? error.message : String(error));
    }
  }, [draft]);

  // Reset draft when dialog opens with fresh store data
  useEffect(() => {
    if (open && stored) {
      setDraft(structuredClone(stored));
      setActiveTab("overview");
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const handlePatchDraft = useCallback((patch: Partial<KnowledgeGraph>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleSave = useCallback(() => {
    setKnowledgegraph(draft);
    setOpen(false);
  }, [draft, setKnowledgegraph, setOpen]);

  const handleReset = useCallback(() => {
    if (stored) {
      setDraft(structuredClone(stored));
    }
  }, [stored]);

  const handleClose = useCallback(() => {
    setOpen(false);
    setGeoRefNodeId(null);
    setEdgeBuilderOpen(false);
  }, [setOpen]);

  // GeoRef editing
  const geoRefNode = geoRefNodeId
    ? draft.nodes.find((n) => n.id === geoRefNodeId) ?? null
    : null;

  const handleSaveGeoRefs = useCallback(
    (nodeId: string, geoRefs: KGGeoRef[]) => {
      const updated = draft.nodes.map((n) =>
        n.id === nodeId ? { ...n, geoRefs } : n,
      );
      handlePatchDraft({ nodes: updated });
      setGeoRefNodeId(null);
    },
    [draft.nodes, handlePatchDraft],
  );

  // Edge creation
  const handleCreateEdge = useCallback(
    (edge: KGEdge) => {
      handlePatchDraft({ edges: [...draft.edges, edge] });
      setEdgeBuilderOpen(false);
    },
    [draft.edges, handlePatchDraft],
  );

  const tabLabels: Record<KgEditorTab, string> = {
    overview: t("knowledgeGraph.tabs.overview"),
    nodes: t("knowledgeGraph.tabs.nodes"),
    edges: t("knowledgeGraph.tabs.edges"),
    visualization: t("knowledgeGraph.tabs.visualization"),
  };
  const handleVisualizationChange = useCallback(
    (vis: KGVisualization) => {
      handlePatchDraft({ visualization: vis });
    },
    [handlePatchDraft],
  );

  if (!open) return null;

  return (
    <>
      <Dialog open={open} onOpenChange={(v) => !v && handleClose()}>
        <DialogContent className="w-[600px] max-h-[85vh] flex flex-col gap-0 p-0">
          {/* Header */}
          <DialogHeader className="border-b px-5 py-3 shrink-0">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Network className="h-5 w-5" />
                <DialogTitle className="text-sm">
                  {draft.title || t("knowledgeGraph.title")}
                </DialogTitle>
              </div>
            </div>
            {draft.description && (
              <DialogDescription className="text-xs">
                {draft.description}
              </DialogDescription>
            )}
          </DialogHeader>

          {/* Tab bar */}
          <div className="flex items-center border-b shrink-0 px-2">
            {KG_EDITOR_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors ${
                  activeTab === tab.id
                    ? "border-primary text-primary"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
                onClick={() => setActiveTab(tab.id)}
              >
                {tabLabels[tab.id]}
              </button>
            ))}
          </div>

          <Separator />

          {/* Tab content */}
          <ScrollArea className="flex-1 min-h-0 px-5 py-4">
            {activeTab === "overview" && (
              <KgMetadataTab draft={draft} onChange={handlePatchDraft} />
            )}
            {activeTab === "nodes" && (
              <KgNodesTab
                draft={draft}
                onChange={handlePatchDraft}
                mapControllerRef={mapControllerRef}
                onEditGeoRefs={setGeoRefNodeId}
              />
            )}
            {activeTab === "edges" && (
              <KgEdgesTab
                draft={draft}
                onChange={handlePatchDraft}
                onAddEdge={() => setEdgeBuilderOpen(true)}
              />
            )}
            {activeTab === "visualization" && (
              <KgVisualizationTab
                visualization={
                  draft.visualization ?? {
                    layout: "force",
                    showGeoNodes: true,
                    nodeColors: {},
                    edgeWidthByConfidence: false,
                    poiHighlight: {
                      highlightNodes: true,
                      highlightEdges: true,
                      highlightBlocks: false,
                    },
                  }
                }
                onChange={handleVisualizationChange}
              />
            )}
          </ScrollArea>

          {/* Footer */}
          <div className="flex items-center justify-between gap-2 border-t px-5 py-3 shrink-0">
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={handleReset}
                disabled={!stored}
              >
                <RotateCcw className="h-3.5 w-3.5 me-1" />
                {t("knowledgeGraph.common.reset")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="h-3.5 w-3.5 me-1" />
                {t("knowledgeGraph.common.import")}
              </Button>
              <Button variant="outline" size="sm" onClick={() => void handleExport()}>
                <Download className="h-3.5 w-3.5 me-1" />
                {t("knowledgeGraph.common.export")}
              </Button>
            </div>
            <div className="flex items-center gap-2">
              <div className="min-h-[1.25rem] text-xs text-destructive">{importError}</div>
              <Button variant="outline" size="sm" onClick={handleClose}>
                {t("knowledgeGraph.common.cancel")}
              </Button>
              <Button size="sm" onClick={handleSave}>
                {t("knowledgeGraph.common.save")}
              </Button>
            </div>
          </div>
        </DialogContent>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={handleImportFile}
        />
      </Dialog>

      {/* GeoRef sub-editor */}
      <KgGeoRefEditor
        open={geoRefNodeId !== null}
        onClose={() => setGeoRefNodeId(null)}
        node={geoRefNode}
        mapControllerRef={mapControllerRef}
        onSave={handleSaveGeoRefs}
      />

      {/* Edge builder sub-dialog */}
      <KgEdgeBuilder
        open={edgeBuilderOpen}
        onClose={() => setEdgeBuilderOpen(false)}
        nodes={draft.nodes}
        onCreate={handleCreateEdge}
      />
    </>
  );
}

import { useCallback, useState } from "react";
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
} from "@geolibre/ui";
import { Plus, Trash2, Crosshair } from "lucide-react";
import type { KGGeoRef, KGNode } from "@geolibre/core";
import type { MapController } from "@geolibre/map";

interface KgGeoRefEditorProps {
  open: boolean;
  onClose: () => void;
  node: KGNode | null;
  mapControllerRef: React.RefObject<MapController | null>;
  onSave: (nodeId: string, geoRefs: KGGeoRef[]) => void;
}

/**
 * Dialog for editing a node's geographic references.
 * Supports manual coordinate input and map-based picker.
 */
export function KgGeoRefEditor({
  open,
  onClose,
  node,
  mapControllerRef,
  onSave,
}: KgGeoRefEditorProps) {
  const { t } = useTranslation();
  const [geoRefs, setGeoRefs] = useState<KGGeoRef[]>([]);
  const [pickMode, setPickMode] = useState(false);

  // Initialize from node when opened
  const [initialized, setInitialized] = useState(false);
  if (open && !initialized && node) {
    setGeoRefs(node.geoRefs ? [...node.geoRefs] : []);
    setPickMode(false);
    setInitialized(true);
  }
  if (!open && initialized) {
    // Reset on close
    // useEffect pattern doesn't work well here, use a simpler approach
  }

  const handleClose = useCallback(() => {
    if (node) {
      onSave(node.id, geoRefs);
    }
    setInitialized(false);
    onClose();
  }, [node, geoRefs, onSave, onClose]);

  const handleAddManual = useCallback(() => {
    setGeoRefs((prev) => [
      ...prev,
      { sourceBlockIds: [], location: { lng: 0, lat: 0 } },
    ]);
  }, []);

  const handleRemove = useCallback((index: number) => {
    setGeoRefs((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const handleCoordChange = useCallback(
    (index: number, field: "lng" | "lat", value: string) => {
      const num = parseFloat(value);
      if (isNaN(num)) return;
      setGeoRefs((prev) =>
        prev.map((ref, i) =>
          i === index
            ? { ...ref, location: { ...ref.location!, [field]: num } }
            : ref,
        ),
      );
    },
    [],
  );

  const togglePickMode = useCallback(() => {
    setPickMode((prev) => !prev);
  }, []);

  if (!node) return null;

  return (
    <Dialog open={open} onOpenChange={(v) => !v && handleClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="text-sm">
            {t("knowledgeGraph.geoRef.title")} — {node.label}
          </DialogTitle>
          <DialogDescription>
            {t("knowledgeGraph.geoRef.description")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant={pickMode ? "default" : "outline"}
              onClick={togglePickMode}
            >
              <Crosshair className="h-3.5 w-3.5 me-1" />
              {t("knowledgeGraph.geoRef.field.pickFromMap")}
            </Button>
            <Button size="sm" variant="outline" onClick={handleAddManual}>
              <Plus className="h-3.5 w-3.5 me-1" />
              {t("knowledgeGraph.geoRef.add")}
            </Button>
          </div>

          {pickMode && (
            <div className="text-[10px] text-muted-foreground p-2 border rounded bg-muted/30">
              {t("knowledgeGraph.geoRef.pickHint")}
            </div>
          )}

          <ScrollArea className="max-h-[40vh]">
            {geoRefs.length === 0 ? (
              <div className="text-xs text-muted-foreground py-4 text-center">
                {t("knowledgeGraph.geoRef.empty")}
              </div>
            ) : (
              <div className="space-y-2">
                {geoRefs.map((ref, i) => (
                  <div
                    key={i}
                    className="space-y-1.5 p-2 border rounded bg-muted/30"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-medium">
                        Ref #{i + 1}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-5 px-1 text-destructive"
                        onClick={() => handleRemove(i)}
                      >
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label className="text-[10px]">
                          {t("knowledgeGraph.geoRef.field.longitude")}
                        </Label>
                        <Input
                          type="number"
                          step="any"
                          value={ref.location?.lng ?? ""}
                          onChange={(e) =>
                            handleCoordChange(i, "lng", e.target.value)
                          }
                          className="h-7 text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[10px]">
                          {t("knowledgeGraph.geoRef.field.latitude")}
                        </Label>
                        <Input
                          type="number"
                          step="any"
                          value={ref.location?.lat ?? ""}
                          onChange={(e) =>
                            handleCoordChange(i, "lat", e.target.value)
                          }
                          className="h-7 text-xs"
                        />
                      </div>
                    </div>
                    {ref.osm && (
                      <div className="text-[10px] text-muted-foreground">
                        {t("knowledgeGraph.geoRef.osm.type")}: {ref.osm.osmType}{" "}
                        · {t("knowledgeGraph.geoRef.osm.id")}: {ref.osm.osmId}{" "}
                        · {ref.osm.displayName}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </ScrollArea>

          <div className="flex justify-end gap-2 pt-2 border-t">
            <Button variant="outline" size="sm" onClick={handleClose}>
              {t("knowledgeGraph.common.close")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

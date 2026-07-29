import { useTranslation } from "react-i18next";
import { Input, Label, Textarea } from "@geolibre/ui";
import type { KnowledgeGraph } from "@geolibre/core";

interface KgMetadataTabProps {
  /** Mutable copy of the knowledge graph being edited. */
  draft: KnowledgeGraph;
  /** Update a top-level field on the draft. */
  onChange: (patch: Partial<KnowledgeGraph>) => void;
}

/**
 * Overview tab: edit knowledge graph metadata (title, description, source).
 * Timestamp is read-only.
 */
export function KgMetadataTab({ draft, onChange }: KgMetadataTabProps) {
  const { t } = useTranslation();

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="kg-title" className="text-xs">
          {t("knowledgeGraph.overview.titleField")}
        </Label>
        <Input
          id="kg-title"
          value={draft.title}
          onChange={(e) => onChange({ title: e.target.value })}
          placeholder={t("knowledgeGraph.overview.titlePlaceholder")}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="kg-description" className="text-xs">
          {t("knowledgeGraph.overview.descriptionField")}
        </Label>
        <Textarea
          id="kg-description"
          value={draft.description}
          onChange={(e) => onChange({ description: e.target.value })}
          placeholder={t("knowledgeGraph.overview.descriptionPlaceholder")}
          rows={3}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="kg-source" className="text-xs">
          {t("knowledgeGraph.overview.sourceField")}
        </Label>
        <Input
          id="kg-source"
          value={draft.source}
          onChange={(e) => onChange({ source: e.target.value })}
          placeholder={t("knowledgeGraph.overview.sourcePlaceholder")}
        />
      </div>

      <div className="space-y-2">
        <Label className="text-xs">{t("knowledgeGraph.overview.timestampField")}</Label>
        <div className="text-xs text-muted-foreground font-mono">
          {draft.timestamp || "—"}
        </div>
      </div>

      {/* Summary */}
      <div className="text-xs text-muted-foreground pt-2 border-t">
        {t("knowledgeGraph.overview.summary", {
          nodes: draft.nodes.length,
          edges: draft.edges.length,
        })}
      </div>
    </div>
  );
}

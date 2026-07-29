/** Local types for the knowledge graph editor tabs. */

export type KgEditorTab = "overview" | "nodes" | "edges" | "visualization";

export const KG_EDITOR_TABS: { id: KgEditorTab; labelKey: string }[] = [
  { id: "overview", labelKey: "knowledgeGraph.tabs.overview" },
  { id: "nodes", labelKey: "knowledgeGraph.tabs.nodes" },
  { id: "edges", labelKey: "knowledgeGraph.tabs.edges" },
  { id: "visualization", labelKey: "knowledgeGraph.tabs.visualization" },
];

/** Default category colors used when visualization.nodeColors is absent. */
export const DEFAULT_CATEGORY_COLORS: Record<string, string> = {
  LOCATION: "#4CAF50",
  ORGANIZATION: "#2196F3",
  PERSON: "#FF9800",
  EVENT: "#9C27B0",
  CONCEPT: "#607D8B",
  ARTIFACT: "#795548",
  TIME: "#00BCD4",
};

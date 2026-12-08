/**
 * Knowledge graph types — NLP-derived entity-relation graph overlaid on the
 * map. Imported from a separate JSON (e.g. authored by an external pipeline
 * that converts HanLP semantic_result.json into this canonical shape).
 */

/** Entity categories emitted by HanLP NER plus extensions. */
export type KGNodeCategory =
  | "LOCATION"
  | "ORGANIZATION"
  | "PERSON"
  | "TIME"
  | "EVENT"
  | "CONCEPT"
  | "ARTIFACT";

/** Edge types: semantic SRL relations merged with core dependency edges. */
export type KGEdgeType =
  | "SEMANTIC"
  | "AGENT"
  | "PATIENT"
  | "LOCATION_AT"
  | "TIME_AT"
  | "MODIFIER"
  | "COORDINATION";

/** One mention of a node inside a single text block. */
export interface KGMention {
  /** Text-block UUID (matches a block id in the source semantic result). */
  blockId: string;
  /** Character span [start, end] within the block content. */
  span: [number, number];
  confidence: number;
  /** Syntactic role in the clause (Subject / Object / Adverbial). */
  syntacticRole?: string;
  /** Governing verb of the clause. */
  governingVerb?: string;
}

/**
 * Geographic reference that bridges a KG node to one or more POI features in
 * a companion *locations.geolibre.json* file. The external pipeline populates
 * these fields when geocoding succeeds; GeoLibre uses them to draw links
 * between the graph overlay and map markers.
 */
export interface KGGeoRef {
  /**
   * Source text-block IDs. GeoLibre matches these against
   * `feature.properties.source_block_ids` in the locations layer to find the
   * corresponding POI feature(s).
   */
  sourceBlockIds: string[];
  /** Resolved map coordinates (when geocoding succeeded). */
  location?: { lng: number; lat: number };
  /**
   * OSM identifiers for precise POI matching. GeoLibre can use these to find
   * the exact feature in the locations layer without iterating block IDs.
   */
  osm?: {
    osmType: "node" | "way" | "relation";
    osmId: number;
    placeId: string;
    displayName: string;
    className: string;
    featureType: string;
  };
}

/** Provenance trace for an edge back to the source text. */
export interface KGProvenance {
  blockId: string;
  evidence: string;
  source: string;
  confidence: number;
}

/** One node in the knowledge graph (a deduplicated named entity / concept). */
export interface KGNode {
  id: string;
  label: string;
  /** Normalized name (lower-cased, whitespace-collapsed) for matching. */
  normalized: string;
  category: KGNodeCategory;
  /** Number of distinct blocks this entity appears in. */
  frequency: number;
  /** Geographic references — links to POI features in the locations layer. */
  geoRefs?: KGGeoRef[];
  /** Every mention of this entity across text blocks. */
  mentions: KGMention[];
}

/** One directed edge in the knowledge graph (a relation between two nodes). */
export interface KGEdge {
  id: string;
  sourceId: string;
  targetId: string;
  type: KGEdgeType;
  /** Human-readable label (e.g. "nsubj（主语）"). */
  label: string;
  /** Predicate verb for semantic edges. */
  predicateVerb?: string;
  confidence: number;
  provenance: KGProvenance;
}

/** Visualization preferences for the knowledge graph overlay. */
export interface KGVisualization {
  /** Layout algorithm for the graph panel. */
  layout: "force" | "hierarchical" | "geo" | "circular";
  /** Show geolocated nodes on the basemap at their real coordinates. */
  showGeoNodes: boolean;
  /** Per-category node fill colors. */
  nodeColors: Record<string, string>;
  /** Scale edge stroke-width by confidence. */
  edgeWidthByConfidence: boolean;
  /** When a map POI is clicked, which graph elements to highlight. */
  poiHighlight: {
    highlightNodes: boolean;
    highlightEdges: boolean;
    highlightBlocks: boolean;
  };
}

/**
 * Knowledge graph derived from NLP analysis of narrative text.  Imported as a
 * standalone JSON (or embedded in a project file) and visualized as a floating
 * overlay on the map with bidirectional links to POI markers.
 */
export interface KnowledgeGraph {
  title: string;
  description: string;
  /** NLP pipeline identifier (e.g. "hanlp_v2"). */
  source: string;
  /** ISO-8601 build timestamp. */
  timestamp: string;
  nodes: KGNode[];
  edges: KGEdge[];
  visualization?: KGVisualization;
}

/** Default knowledge graph (empty state). */
export const DEFAULT_KNOWLEDGE_GRAPH: KnowledgeGraph = {
  title: "",
  description: "",
  source: "",
  timestamp: "",
  nodes: [],
  edges: [],
};


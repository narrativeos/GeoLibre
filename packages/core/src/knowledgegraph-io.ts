import { normalizeKnowledgeGraph } from "./project";
import type { KnowledgeGraph } from "./types";

/**
 * Serialize a knowledge graph to pretty-printed JSON for export.
 *
 * @param knowledgeGraph The knowledge graph to serialize.
 * @returns A JSON string.
 */
export function serializeKnowledgeGraphJson(
  knowledgeGraph: KnowledgeGraph
): string {
  return JSON.stringify(knowledgeGraph, null, 2);
}

/**
 * Parse a knowledge graph from JSON authored outside GeoLibre.
 *
 * Accepts either a bare knowledge graph object or a full `.geolibre.json` project with
 * a `knowledgeGraph` field, then validates it through the same normalizer used when
 * loading projects.
 *
 * @param text JSON text to import.
 * @returns A normalized knowledge graph.
 * @throws If the JSON is invalid or contains no usable data.
 */
export function parseKnowledgeGraphJson(text: string): KnowledgeGraph {
  const data = JSON.parse(text) as unknown;
  const record =
    data && typeof data === "object"
      ? (data as { knowledgeGraph?: unknown; knowledgegraph?: unknown })
      : null;
  // Accept either a bare knowledge graph object or a full `.geolibre.json`
  // project. Match both the camelCase (`knowledgeGraph`, external tools) and
  // lowercase (`knowledgegraph`, GeoLibre standard) field names, mirroring
  // `parseProject` so a saved project round-trips through import.
  const candidate =
    record && ("knowledgeGraph" in record || "knowledgegraph" in record)
      ? (record.knowledgeGraph ?? record.knowledgegraph)
      : data;
  const normalized = normalizeKnowledgeGraph(candidate);
  if (!normalized) {
    throw new Error("The imported knowledge graph is empty or invalid.");
  }
  return normalized;
}
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_KNOWLEDGE_GRAPH,
  normalizeKnowledgeGraph,
  parseKnowledgeGraphJson,
  serializeKnowledgeGraphJson,
  type KGEdge,
  type KGNode,
  type KnowledgeGraph,
} from "@geolibre/core";

/** A minimal, fully-valid knowledge graph used as a fixture baseline. */
function validNode(overrides: Partial<KGNode> = {}): KGNode {
  return {
    id: "node_LOCATION_北京",
    label: "北京",
    normalized: "北京",
    category: "LOCATION",
    frequency: 3,
    mentions: [
      {
        blockId: "block-1",
        span: [3, 5],
        confidence: 0.99,
        syntacticRole: "Object",
        governingVerb: "畅游",
      },
    ],
    ...overrides,
  };
}

function validEdge(overrides: Partial<KGEdge> = {}): KGEdge {
  return {
    id: "edge_sem_001",
    sourceId: "node_EVENT_畅游",
    targetId: "node_LOCATION_北京",
    type: "PATIENT",
    label: "畅游 → 北京",
    predicateVerb: "畅游",
    confidence: 0.85,
    provenance: {
      blockId: "block-1",
      evidence: "畅游北京",
      source: "srl/畅游",
      confidence: 0.85,
    },
    ...overrides,
  };
}

function validGraph(overrides: Partial<KnowledgeGraph> = {}): KnowledgeGraph {
  return {
    title: "Railway narrative",
    description: "Entities extracted from a travel narrative",
    source: "hanlp_v2",
    timestamp: "2024-01-15T00:00:00Z",
    nodes: [validNode()],
    edges: [validEdge()],
    ...overrides,
  };
}

describe("normalizeKnowledgeGraph", () => {
  it("returns null for non-object input", () => {
    assert.equal(normalizeKnowledgeGraph(null), null);
    assert.equal(normalizeKnowledgeGraph(undefined), null);
    assert.equal(normalizeKnowledgeGraph("a graph"), null);
    assert.equal(normalizeKnowledgeGraph(42), null);
    assert.equal(normalizeKnowledgeGraph([]), null);
  });

  it("returns null when any required top-level field is missing", () => {
    assert.equal(normalizeKnowledgeGraph({ ...validGraph(), title: "" }), null);
    assert.equal(normalizeKnowledgeGraph({ ...validGraph(), description: "" }), null);
    assert.equal(normalizeKnowledgeGraph({ ...validGraph(), source: "" }), null);
    assert.equal(normalizeKnowledgeGraph({ ...validGraph(), timestamp: "" }), null);
    assert.equal(normalizeKnowledgeGraph({ nodes: [], edges: [] }), null);
  });

  it("normalizes a valid graph and preserves its fields", () => {
    const result = normalizeKnowledgeGraph(validGraph());
    assert.ok(result);
    assert.equal(result.title, "Railway narrative");
    assert.equal(result.source, "hanlp_v2");
    assert.equal(result.nodes.length, 1);
    assert.equal(result.edges.length, 1);
    assert.equal(result.nodes[0].id, "node_LOCATION_北京");
    assert.equal(result.edges[0].type, "PATIENT");
  });

  it("drops nodes missing any required field", () => {
    const result = normalizeKnowledgeGraph(
      validGraph({
        nodes: [
          validNode(),
          { ...validNode({ id: "no-label" }), label: "" },
          { ...validNode({ id: "no-category" }), category: "" as never },
          "not-an-object" as never,
        ],
      }),
    );
    assert.ok(result);
    assert.deepEqual(result.nodes.map((n) => n.id), ["node_LOCATION_北京"]);
  });

  it("drops edges missing any required field", () => {
    const result = normalizeKnowledgeGraph(
      validGraph({
        edges: [
          validEdge(),
          { ...validEdge({ id: "no-source" }), sourceId: "" },
          { ...validEdge({ id: "no-type" }), type: "" as never },
        ],
      }),
    );
    assert.ok(result);
    assert.deepEqual(result.edges.map((e) => e.id), ["edge_sem_001"]);
  });

  it("coerces mention span and confidence, dropping mentions without a blockId", () => {
    const result = normalizeKnowledgeGraph(
      validGraph({
        nodes: [
          validNode({
            mentions: [
              { blockId: "b1", span: [1, 2], confidence: 0.5 },
              { blockId: "b2", span: [1] as never, confidence: "x" as never },
              { blockId: "", span: [0, 1], confidence: 0.1 },
            ],
          }),
        ],
      }),
    );
    assert.ok(result);
    const mentions = result.nodes[0].mentions;
    assert.equal(mentions.length, 2);
    assert.deepEqual(mentions[0].span, [1, 2]);
    // Invalid span falls back to undefined; non-numeric confidence falls back to 0.
    assert.equal(mentions[1].span, undefined);
    assert.equal(mentions[1].confidence, 0);
  });

  it("drops geo refs without sourceBlockIds and only attaches valid OSM refs", () => {
    const result = normalizeKnowledgeGraph(
      validGraph({
        nodes: [
          validNode({
            geoRefs: [
              {
                sourceBlockIds: ["b1", "b1", "b2"],
                location: { lng: 116.4, lat: 39.9 },
                osm: {
                  osmType: "relation",
                  osmId: 912940,
                  placeId: "244082",
                  displayName: "北京市",
                  className: "place",
                  featureType: "city",
                },
              },
              { sourceBlockIds: [] },
              {
                sourceBlockIds: ["b3"],
                osm: {
                  osmType: "planet" as never,
                  osmId: 1,
                  placeId: "",
                  displayName: "",
                  className: "",
                  featureType: "",
                },
              },
            ],
          }),
        ],
      }),
    );
    assert.ok(result);
    const geoRefs = result.nodes[0].geoRefs ?? [];
    // The empty-sourceBlockIds ref is dropped. The invalid-OSM-type ref is kept
    // (it has usable sourceBlockIds) but without its osm sub-object, since OSM
    // validity only gates that sub-object, not the whole ref.
    assert.equal(geoRefs.length, 2);
    assert.deepEqual(geoRefs[0].sourceBlockIds, ["b1", "b2"]);
    assert.deepEqual(geoRefs[0].location, { lng: 116.4, lat: 39.9 });
    assert.equal(geoRefs[0].osm?.osmId, 912940);
    assert.deepEqual(geoRefs[1].sourceBlockIds, ["b3"]);
    assert.equal(geoRefs[1].osm, undefined);
  });

  it("only attaches visualization config when a layout is present", () => {
    const withLayout = normalizeKnowledgeGraph(
      validGraph({
        visualization: {
          layout: "force",
          showGeoNodes: true,
          nodeColors: { LOCATION: "#4CAF50" },
          edgeWidthByConfidence: true,
          poiHighlight: { highlightNodes: true, highlightEdges: false, highlightBlocks: false },
        },
      }),
    );
    assert.ok(withLayout);
    assert.equal(withLayout.visualization?.layout, "force");
    assert.equal(withLayout.visualization?.showGeoNodes, true);

    const noLayout = normalizeKnowledgeGraph(
      validGraph({ visualization: { showGeoNodes: true } as never }),
    );
    assert.ok(noLayout);
    assert.equal(noLayout.visualization, undefined);
  });

  it("treats missing nodes/edges arrays as empty", () => {
    const result = normalizeKnowledgeGraph({
      title: "t",
      description: "d",
      source: "s",
      timestamp: "2024-01-01T00:00:00Z",
    });
    assert.ok(result);
    assert.deepEqual(result.nodes, []);
    assert.deepEqual(result.edges, []);
  });
});

describe("knowledgegraph-io", () => {
  it("round-trips a knowledge graph through serialize and parse", () => {
    const graph = validGraph();
    const parsed = parseKnowledgeGraphJson(serializeKnowledgeGraphJson(graph));
    assert.deepEqual(parsed, normalizeKnowledgeGraph(graph));
  });

  it("accepts a bare knowledge graph object", () => {
    const parsed = parseKnowledgeGraphJson(JSON.stringify(validGraph()));
    assert.equal(parsed.title, "Railway narrative");
    assert.equal(parsed.nodes.length, 1);
  });

  it("accepts a full project using the camelCase knowledgeGraph field", () => {
    const project = { version: 1, name: "p", mapView: {}, knowledgeGraph: validGraph() };
    const parsed = parseKnowledgeGraphJson(JSON.stringify(project));
    assert.equal(parsed.title, "Railway narrative");
  });

  it("accepts a full project using the lowercase knowledgegraph field", () => {
    const project = { version: 1, name: "p", mapView: {}, knowledgegraph: validGraph() };
    const parsed = parseKnowledgeGraphJson(JSON.stringify(project));
    assert.equal(parsed.title, "Railway narrative");
  });

  it("throws on invalid JSON", () => {
    assert.throws(() => parseKnowledgeGraphJson("{ not json"));
  });

  it("throws when the payload normalizes to nothing", () => {
    assert.throws(() => parseKnowledgeGraphJson(JSON.stringify({ title: "only a title" })));
    assert.throws(() => parseKnowledgeGraphJson(JSON.stringify(null)));
  });
});

describe("DEFAULT_KNOWLEDGE_GRAPH", () => {
  it("normalizes to null because it has no required metadata", () => {
    // The empty default carries no title/description/source/timestamp, so the
    // normalizer (which guards the saved project) treats it as "nothing to keep".
    assert.equal(normalizeKnowledgeGraph(DEFAULT_KNOWLEDGE_GRAPH), null);
  });
});

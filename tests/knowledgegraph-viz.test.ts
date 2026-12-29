import { act, fireEvent, render, screen, useAppStore, waitFor } from "./helpers/dom";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import type { KGEdge, KGNode, KnowledgeGraph } from "@geolibre/core";

// Loaded after the harness so the component's CSS imports and Vite globals resolve.
const { KnowledgeGraphViz } =
  await import("../apps/geolibre-desktop/src/components/knowledgegraph/KnowledgeGraphViz");

function node(id: string, label: string, category: KGNode["category"], frequency: number): KGNode {
  return { id, label, normalized: label.toLowerCase(), category, frequency, mentions: [] };
}

function edge(id: string, sourceId: string, targetId: string, label: string): KGEdge {
  return {
    id,
    sourceId,
    targetId,
    type: "SEMANTIC",
    label,
    confidence: 0.9,
    provenance: { blockId: "b1", evidence: label, source: "test", confidence: 0.9 },
  };
}

/** Seed a two-node, one-edge graph, like a project with one loaded. */
function seedGraph(): KnowledgeGraph {
  const graph: KnowledgeGraph = {
    title: "Corpus entities",
    description: "",
    source: "test",
    timestamp: "2026-01-01T00:00:00Z",
    nodes: [
      node("n1", "Ada Lovelace", "PERSON", 3),
      node("n2", "Analytical Engine", "ARTIFACT", 12),
    ],
    edges: [edge("e1", "n1", "n2", "worked on")],
  };
  act(() => {
    useAppStore.getState().setKnowledgegraph(graph);
    useAppStore.getState().setKnowledgegraphVizEnabled(true);
  });
  return graph;
}

function renderPanel() {
  return render(
    createElement(KnowledgeGraphViz, { mapControllerRef: { current: null } }),
  );
}

describe("KnowledgeGraphViz", () => {
  it("stays hidden until a knowledge graph and the panel flag are set", () => {
    renderPanel();
    assert.equal(screen.queryByText("Corpus entities"), null);
    seedGraph();
    assert.ok(screen.getByText("Corpus entities"));
  });

  it("renders the header, summary counts and category tabs from the store", async () => {
    seedGraph();
    renderPanel();
    await waitFor(() => assert.match(document.body.textContent ?? "", /2 .*nodes/));
    await waitFor(() => assert.match(document.body.textContent ?? "", /1 .*edges/));
    // Tabs are offered per category.
    assert.ok(screen.getByRole("button", { name: /PERSON/ }));
    assert.ok(screen.getByRole("button", { name: /ARTIFACT/ }));
  });

  it("lists nodes under a category tab and shows details on click", async () => {
    seedGraph();
    renderPanel();
    await waitFor(() => assert.ok(screen.getByRole("button", { name: /PERSON/ })));
    fireEvent.click(screen.getByRole("button", { name: /PERSON/ }));
    const list = screen.getByRole("button", { name: /Ada Lovelace/ });
    assert.match(list.textContent ?? "", /×3/);
    fireEvent.click(list);
    // The detail view names the node and its connected edge.
    const body = document.body.textContent ?? "";
    assert.match(body, /worked on/);
    assert.match(body, /Analytical Engine/);
    // Back returns to the list.
    fireEvent.click(screen.getByRole("button", { name: /Back/ }));
    assert.ok(screen.getByRole("button", { name: /Ada Lovelace/ }));
  });

  it("closes the panel from the header close button", async () => {
    seedGraph();
    renderPanel();
    await waitFor(() => assert.ok(screen.getByText("Corpus entities")));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    assert.equal(screen.queryByText("Corpus entities"), null);
    assert.equal(useAppStore.getState().ui.knowledgegraphVizEnabled, false);
  });
});
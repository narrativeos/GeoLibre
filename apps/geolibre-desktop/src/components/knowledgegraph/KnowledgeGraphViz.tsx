import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  useAppStore,
  type KGEdge,
  type KGNode,
} from "@geolibre/core";
import type { MapEngine } from "@geolibre/map";
import { Button, ScrollArea } from "@geolibre/ui";
import { GripHorizontal, GripVertical, Network, X, ChevronUp, ChevronDown, Link, Link2Off } from "lucide-react";
import { Graph, type EdgeData, type IElementEvent, type IViewportEvent, type NodeData } from "@antv/g6";
import { KnowledgeGraphMapLinks } from "./KnowledgeGraphMapLinks";
import { clamp } from "../../lib/clamp";
import { PANEL_RESIZE_END_EVENT, PANEL_RESIZE_START_EVENT } from "../../lib/panel-resize";

interface KnowledgeGraphVizProps {
  mapControllerRef: React.RefObject<MapEngine | null>;
}

/** The 8 resize directions for the panel's edges and corners. */
type ResizeDirection =
  | "left"
  | "right"
  | "top"
  | "bottom"
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right";

const CATEGORY_COLORS: Record<string, string> = {
  LOCATION: "#5470c6",
  ORGANIZATION: "#91c7ae",
  PERSON: "#f39b12",
  EVENT: "#845eb5",
  CONCEPT: "#789399",
  ARTIFACT: "#e1b12c",
  TIME: "#6dc879",
};

/** Color for LOCATION nodes that have geographic references (geoRefs with location) */
const LOCATION_GEOREF_COLOR = "#e74c3c";

/** Check if a KG node has a valid geographic reference */
function hasGeoLocation(node: KGNode | undefined): boolean {
  return !!(node?.geoRefs?.[0]?.location);
}

/** Get the display color for a node, considering geoRefs for LOCATION category */
function getNodeColor(node: KGNode | undefined, colors: Record<string, string>): string {
  if (!node) return "#888";
  if (node.category === "LOCATION" && hasGeoLocation(node)) {
    return LOCATION_GEOREF_COLOR;
  }
  return colors[node.category] || "#5470c6";
}

// 节点形状映射 (G6 v5 built-in types)
const CATEGORY_SHAPES: Record<string, string> = {
  LOCATION: 'circle',
  ORGANIZATION: 'rect',
  PERSON: 'diamond',
  EVENT: 'ellipse',
  CONCEPT: 'hexagon',
  ARTIFACT: 'triangle',
  TIME: 'star',
};

/**
 * G6 v5 forwards the element datum to style/layout callbacks, but its public
 * typings do not describe the custom fields this graph feeds in (`label`,
 * `category`, `frequency`, `source`, `target`). Those fields may live at the
 * datum's top level or under `data` depending on which mapping produced the
 * datum, so read them through these typed accessors instead of `any`.
 */
function datumValue(datum: NodeData | EdgeData | undefined, key: string): unknown {
  const rec = datum as ({ data?: Record<string, unknown> } & Record<string, unknown>) | undefined;
  return rec?.data?.[key] || rec?.[key];
}

function datumString(datum: NodeData | EdgeData | undefined, key: string): string | undefined {
  const value = datumValue(datum, key);
  return typeof value === "string" ? value : undefined;
}

function datumNumber(datum: NodeData | EdgeData | undefined, key: string): number | undefined {
  const value = datumValue(datum, key);
  return typeof value === "number" ? value : undefined;
}

/**
 * Internal G6 v5 element handles and accessors KnowledgeGraphViz reaches for.
 * `getNodes`/`getEdges`/`findById` are not on the public `Graph` type yet, so
 * describe them locally instead of `any`.
 */
interface KgGraphElement {
  getId?: () => string | undefined;
  cfg?: { data?: { id?: string }; id?: string; source?: string; target?: string };
  getAttributes?: () => { x?: number; y?: number } | undefined;
  attrs?: { x?: number; y?: number };
  getData?: () => { id?: string; source?: string; target?: string } | undefined;
  updateStyle?: (style: Record<string, string | number>) => void;
}

type KgGraphInternals = Graph & {
  getNodes?: () => KgGraphElement[];
  getEdges?: () => KgGraphElement[];
  findById?: (id: string) => KgGraphElement | undefined;
  getElementByID?: (id: string) => KgGraphElement | undefined;
};

/** Manual-resize clamps (px). */
const MIN_PANEL_WIDTH = 400;
const MAX_PANEL_WIDTH = 1200;
const DEFAULT_PANEL_WIDTH = 680;
const MIN_PANEL_HEIGHT = 300;
const DEFAULT_PANEL_HEIGHT = 520;

/**
 * Initial bottom offset (px) for the panel, chosen to clear the map's
 * bottom-right control cluster (zoom/compass). The initial right offset is
 * computed dynamically from the map area's right edge (see the mount effect
 * below) so the panel starts clear of the right sidebar regardless of width.
 */
const INITIAL_BOTTOM = 96;

/** Graph / data split clamps (px). */
const MIN_GRAPH_HEIGHT = 150;
const MIN_DATA_HEIGHT = 100;
const DEFAULT_GRAPH_HEIGHT = 300;

/**
 * Approximate fixed chrome height (px) inside the panel: header + summary bar
 * + category tabs + splitter. Used to clamp the graph height so the data list
 * always keeps at least MIN_DATA_HEIGHT.
 */
const FIXED_CHROME_HEIGHT = 96;

/** localStorage key for persisting panel dimensions. */
const KG_PANEL_SIZE_KEY = "geolibre-kg-panel-size";

/**
 * Knowledge graph visualization panel using AntV G6 v5.
 */
export function KnowledgeGraphViz({ mapControllerRef }: KnowledgeGraphVizProps) {
  const { t } = useTranslation();
  const visible = useAppStore((s) => s.ui.knowledgegraphVizEnabled);
  const setVisible = useAppStore((s) => s.setKnowledgegraphVizEnabled);
  const knowledgegraph = useAppStore((s) => s.knowledgegraph);
  const kgMapLinkEnabled = useAppStore((s) => s.ui.kgMapLinkEnabled);
  const setKgMapLinkEnabled = useAppStore((s) => s.setKgMapLinkEnabled);
  const setKgSelectedNodeId = useAppStore((s) => s.setKgSelectedNodeId);

  const [collapsed, setCollapsed] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState<string | null>(null);

  // Resizable panel dimensions — restore from localStorage when available.
  const [panelWidth, setPanelWidth] = useState<number>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KG_PANEL_SIZE_KEY) ?? "null");
      if (saved) return clamp(saved.width, MIN_PANEL_WIDTH, MAX_PANEL_WIDTH);
    } catch { /* ignore */ }
    return DEFAULT_PANEL_WIDTH;
  });
  const [panelHeight, setPanelHeight] = useState<number>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KG_PANEL_SIZE_KEY) ?? "null");
      if (saved) return clamp(saved.height, MIN_PANEL_HEIGHT, Infinity);
    } catch { /* ignore */ }
    return DEFAULT_PANEL_HEIGHT;
  });

  // Internal split: graph height vs data list height — restore from localStorage.
  const [graphHeight, setGraphHeight] = useState<number>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KG_PANEL_SIZE_KEY) ?? "null");
      if (saved?.graphHeight) return clamp(saved.graphHeight, MIN_GRAPH_HEIGHT, Infinity);
    } catch { /* ignore */ }
    return DEFAULT_GRAPH_HEIGHT;
  });

  // Persist dimensions on every change so the next session picks them up.
  useEffect(() => {
    localStorage.setItem(KG_PANEL_SIZE_KEY, JSON.stringify({ width: panelWidth, height: panelHeight, graphHeight }));
  }, [panelWidth, panelHeight, graphHeight]);

  // Keep the graph height within the valid range whenever the panel height
  // changes (e.g. after a resize), so the data list always keeps its min height.
  useEffect(() => {
    const maxH = panelHeight - FIXED_CHROME_HEIGHT - MIN_DATA_HEIGHT;
    setGraphHeight((h) => clamp(h, MIN_GRAPH_HEIGHT, Math.max(MIN_GRAPH_HEIGHT, maxH)));
  }, [panelHeight]);

  // Map linking: expose node positions to the KnowledgeGraphMapLinks overlay
  const nodePositionsRef = useRef<Map<string, { x: number; y: number }>>(new Map());

  /** Get the panel's DOM bounding rect (for the link overlay) */
  const getPanelRect = useCallback(() => {
    return panelRef.current?.getBoundingClientRect() ?? null;
  }, []);

  /** Get a node's center position within the panel (for the link overlay) */
  const getNodePosition = useCallback((nodeId: string) => {
    const pos = nodePositionsRef.current.get(nodeId);
    if (!pos) return null;
    const panelRect = panelRef.current?.getBoundingClientRect();
    const containerRect = containerRef.current?.getBoundingClientRect();
    if (!panelRect || !containerRect) return null;
    // G6 canvas coordinates are relative to the container div, so add the
    // container's offset within the panel to get the position in panel coords.
    return {
      x: pos.x + (containerRect.left - panelRect.left),
      y: pos.y + (containerRect.top - panelRect.top),
    };
  }, []);

  // Draggable panel position (bounding box: top-left corner offset from the
  // container's top-left). Resizing any edge/corner adjusts left/top/width/height.
  const EDGE_MARGIN = 12;
  const [position, setPosition] = useState<{ left: number; top: number }>(() => ({
    left: EDGE_MARGIN,
    top: EDGE_MARGIN,
  }));
  const panelRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const graphRef = useRef<Graph | null>(null);
  const zoomLevelRef = useRef<number>(1);
  const isDraggingRef = useRef(false);
  const panelWidthRef = useRef(panelWidth);
  panelWidthRef.current = panelWidth;
  const panelHeightRef = useRef(panelHeight);
  panelHeightRef.current = panelHeight;
  const isSplitterDraggingRef = useRef(false);

  // On open, position the panel's initial top-left corner so its right edge
  // sits clear of the right sidebar: measure the map area's right edge (the
  // sidebar's left edge) and place the panel (rightInset + EDGE_MARGIN) to the
  // left of it, with its bottom edge INITIAL_BOTTOM above the container bottom.
  // Runs once on mount so a later user drag is never overridden; when the map
  // area is absent (viewer/embed) the default corner position is kept.
  useLayoutEffect(() => {
    const mapArea = document.querySelector<HTMLElement>("[data-map-area]");
    const containingBlock = panelRef.current?.offsetParent as HTMLElement | null;
    if (!mapArea || !containingBlock) return;
    const blockRect = containingBlock.getBoundingClientRect();
    const mapRect = mapArea.getBoundingClientRect();
    const rightInset = blockRect.right - mapRect.right;
    if (rightInset < 0) return;
    const left = blockRect.width - rightInset - EDGE_MARGIN - panelWidthRef.current;
    const top = blockRect.height - INITIAL_BOTTOM - panelHeightRef.current;
    setPosition({ left, top });
  }, []);

  // --- Drag to reposition the panel ---
  const handleDragStart = (event: ReactPointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    const startLeft = position.left;
    const startTop = position.top;
    isDraggingRef.current = true;
    const onMove = (e: PointerEvent) => {
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const shellRect = document.body.getBoundingClientRect();
      const newLeft = clamp(startLeft + dx, EDGE_MARGIN, shellRect.width - panelWidthRef.current - EDGE_MARGIN);
      const newTop = clamp(startTop + dy, EDGE_MARGIN, shellRect.height - panelHeightRef.current - EDGE_MARGIN);
      setPosition({ left: newLeft, top: newTop });
    };
    const onUp = () => {
      isDraggingRef.current = false;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // --- Edge / corner resize (all 8 directions) ---
  // Bounding-box model: dragging an edge or corner adjusts left/top/width/height
  // so the grabbed edge moves with the pointer while the opposite edge stays put.
  const handleResizeStart = (direction: ResizeDirection) => (event: ReactPointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    const startLeft = position.left;
    const startTop = position.top;
    const startW = panelWidth;
    const startH = panelHeight;
    window.dispatchEvent(new CustomEvent(PANEL_RESIZE_START_EVENT));
    const onMove = (e: PointerEvent) => {
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const shellRect = document.body.getBoundingClientRect();
      const hasLeft = direction.includes("left");
      const hasRight = direction.includes("right");
      const hasTop = direction.includes("top");
      const hasBottom = direction.includes("bottom");
      let newW = startW;
      let newH = startH;
      if (hasRight) newW = startW + dx;
      if (hasLeft) newW = startW - dx;
      if (hasBottom) newH = startH + dy;
      if (hasTop) newH = startH - dy;
      newW = clamp(newW, MIN_PANEL_WIDTH, Math.min(MAX_PANEL_WIDTH, shellRect.width - EDGE_MARGIN * 2));
      newH = clamp(newH, MIN_PANEL_HEIGHT, shellRect.height - EDGE_MARGIN * 2);
      // The moving edge shifts the top-left corner by the amount the size changed.
      let newLeft = startLeft;
      let newTop = startTop;
      if (hasLeft) newLeft = startLeft + (startW - newW);
      if (hasTop) newTop = startTop + (startH - newH);
      newLeft = clamp(newLeft, EDGE_MARGIN, shellRect.width - newW - EDGE_MARGIN);
      newTop = clamp(newTop, EDGE_MARGIN, shellRect.height - newH - EDGE_MARGIN);
      setPanelWidth(newW);
      setPanelHeight(newH);
      setPosition({ left: newLeft, top: newTop });
    };
    const onUp = () => {
      window.dispatchEvent(new CustomEvent(PANEL_RESIZE_END_EVENT));
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // --- Horizontal splitter: resize graph height vs data list height ---
  const handleSplitterDragStart = (event: ReactPointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const startY = event.clientY;
    const startGraphH = graphHeight;
    isSplitterDraggingRef.current = true;
    const onMove = (e: PointerEvent) => {
      const dy = e.clientY - startY;
      const maxH = panelHeightRef.current - FIXED_CHROME_HEIGHT - MIN_DATA_HEIGHT;
      const newH = clamp(startGraphH + dy, MIN_GRAPH_HEIGHT, Math.max(MIN_GRAPH_HEIGHT, maxH));
      setGraphHeight(newH);
    };
    const onUp = () => {
      isSplitterDraggingRef.current = false;
      // Re-fit once after the drag so the graph settles into the final size
      // without re-fitting on every pointermove (which feels jumpy).
      if (graphRef.current) void graphRef.current.fitView();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const customColors = knowledgegraph?.visualization?.nodeColors;
  const colors = useMemo(() => ({ ...CATEGORY_COLORS, ...customColors }), [customColors]);

  const nodeMap = useMemo(() => {
    if (!knowledgegraph) return new Map<string, KGNode>();
    const map = new Map<string, KGNode>();
    for (const node of knowledgegraph.nodes) {
      map.set(node.id, node);
    }
    return map;
  }, [knowledgegraph]);

  // Limit displayed nodes for performance - increased for better visualization
  const MAX_DISPLAYED_NODES = 500;
  const displayedNodes = useMemo(() => {
    if (!knowledgegraph) return [];
    return knowledgegraph.nodes
      .slice()
      .sort((a, b) => b.frequency - a.frequency)
      .slice(0, MAX_DISPLAYED_NODES);
  }, [knowledgegraph]);

  const displayedNodeIds = useMemo(() => {
    const ids = new Set<string>();
    for (const node of displayedNodes) ids.add(node.id);
    return ids;
  }, [displayedNodes]);

  // Only show edges between displayed nodes
  const displayedEdges = useMemo(() => {
    if (!knowledgegraph) return [];
    return knowledgegraph.edges.filter(
      (e) => displayedNodeIds.has(e.sourceId) && displayedNodeIds.has(e.targetId)
    );
  }, [knowledgegraph, displayedNodeIds]);

  const nodesByCategory = useMemo(() => {
    if (!knowledgegraph) return {};
    const groups: Record<string, KGNode[]> = {};
    for (const node of knowledgegraph.nodes) {
      if (!groups[node.category]) groups[node.category] = [];
      groups[node.category].push(node);
    }
    for (const cat of Object.keys(groups)) {
      groups[cat].sort((a, b) => b.frequency - a.frequency);
    }
    return groups;
  }, [knowledgegraph]);

  const connectedEdges = useMemo(() => {
    if (!knowledgegraph || !selectedNodeId) return [];
    return knowledgegraph.edges.filter(
      (e) => e.sourceId === selectedNodeId || e.targetId === selectedNodeId,
    );
  }, [knowledgegraph, selectedNodeId]);

  const selectedNode = selectedNodeId ? nodeMap.get(selectedNodeId) : null;

  // Initialize G6 v5 graph
  useEffect(() => {
    if (!knowledgegraph || displayedNodes.length === 0) return;

    // Destroy existing graph
    if (graphRef.current) {
      graphRef.current.destroy();
      graphRef.current = null;
    }

    // Use requestAnimationFrame to poll until container is ready
    const rafIds: number[] = [];
    let initialized = false;

    const tryInit = () => {
      if (initialized) return;
      const container = containerRef.current;
      if (!container) {
        // Container not ready, try again next frame
        rafIds.push(requestAnimationFrame(tryInit));
        return;
      }

      const width = container.clientWidth || 640;
      const height = container.clientHeight || 320;
      if (width === 0 || height === 0) {
        rafIds.push(requestAnimationFrame(tryInit));
        return;
      }

      initialized = true;

      // Transform data to G6 v5 format
      const graphData = {
        nodes: displayedNodes.map((node) => ({
          id: node.id,
          label: node.label,
          category: node.category,
          frequency: node.frequency,
        })),
        edges: displayedEdges.map((edge, index) => ({
          id: edge.id || `${edge.sourceId}-${edge.targetId}-${index}`,
          source: edge.sourceId,
          target: edge.targetId,
          label: edge.label || edge.type,
        })),
      };

      let graph: Graph | null = null;

      try {
        graph = new Graph({
          container,
          width,
          height,
          data: graphData,
          node: {
            type: (d: NodeData) => {
              const cat = datumString(d, 'category');
              return (cat && CATEGORY_SHAPES[cat]) || 'circle';
            },
            style: {
              fill: (d: NodeData) => {
                const nodeId = datumString(d, 'id');
                const kgNode = nodeId ? nodeMap.get(nodeId) : undefined;
                return getNodeColor(kgNode, colors);
              },
              stroke: (d: NodeData) => {
                const freq = datumNumber(d, 'frequency') || 1;
                return freq > 10 ? '#333' : '#fff';
              },
              lineWidth: (d: NodeData) => {
                const freq = datumNumber(d, 'frequency') || 1;
                return freq > 10 ? 2 : 1;
              },
              radius: (d: NodeData) => {
                const freq = datumNumber(d, 'frequency') || 1;
                return Math.max(4, Math.min(15, Math.log(freq + 1) * 5));
              },
              // G6 v5 label properties (from BaseNodeStyleProps)
              label: true,
              labelText: (d: NodeData) => {
                return datumString(d, 'label') || datumString(d, 'id') || '';
              },
              labelFontSize: (d: NodeData) => {
                const freq = datumNumber(d, 'frequency') || 0;
                return freq > 20 ? 11 : 9;
              },
              labelFill: '#000',
              labelPlacement: 'bottom',
              labelBackground: true,
              labelBackgroundFill: '#fff',
            },
          },
          edge: {
            type: 'line',
            style: {
              stroke: (d: EdgeData) => {
                const source = datumString(d, 'source');
                const target = datumString(d, 'target');
                const sourceNode = displayedNodes.find(n => n.id === source);
                const targetNode = displayedNodes.find(n => n.id === target);
                if ((sourceNode?.frequency || 0) > 5 && (targetNode?.frequency || 0) > 5) {
                  return '#666';
                }
                return '#ccc';
              },
              lineWidth: (d: EdgeData) => {
                const source = datumString(d, 'source');
                const target = datumString(d, 'target');
                const sourceNode = displayedNodes.find(n => n.id === source);
                const targetNode = displayedNodes.find(n => n.id === target);
                if ((sourceNode?.frequency || 0) > 5 && (targetNode?.frequency || 0) > 5) {
                  return 1.5;
                }
                return 0.5;
              },
              opacity: 0.6,
            },
          },
          layout: {
            type: 'd3-force',
            collide: {
              radius: (d: NodeData) => {
                const freq = datumNumber(d, 'frequency') || 1;
                return Math.max(8, Math.min(25, Math.log(freq + 1) * 5));
              },
            },
            linkDistance: (d: NodeData) => {
              const source = datumString(d, 'source');
              const target = datumString(d, 'target');
              const sourceNode = displayedNodes.find(n => n.id === source);
              const targetNode = displayedNodes.find(n => n.id === target);
              const avgFreq = (((sourceNode?.frequency || 0) + 1) + ((targetNode?.frequency || 0) + 1)) / 2;
              return Math.max(40, 120 - avgFreq * 5);
            },
            nodeStrength: -30,
            linkStrength: 0.3,
            alphaDecay: 0.02,
            alphaMin: 0.001,
            iterations: 500,
          },
          behaviors: [
            { type: 'drag-canvas' },
            { type: 'zoom-canvas' },
            { type: 'drag-element-force' },
          ],
        });

        void graph.render().catch((err: unknown) => {
          // Headless/no-canvas environments (e.g. tests) can fail the async
          // first render after the constructor succeeded; log like the sync path.
          console.error('Knowledge graph render failed:', err);
        });

        graph.on('node:click', (e: IElementEvent) => {
          const target = e.target as
            | { getId?: () => string | undefined; attr?: (name: string) => unknown }
            | undefined;
          const nodeId = target?.getId?.() || (target?.attr?.('id') as string | undefined);
          const kgNode = nodeId ? nodeMap.get(nodeId) : undefined;
          if (kgNode && nodeId) {
            setSelectedNodeId(nodeId);
            setKgSelectedNodeId(nodeId);
            if (kgNode.geoRefs && kgNode.geoRefs.length > 0 && kgNode.geoRefs[0].location) {
              const loc = kgNode.geoRefs[0].location;
              const controller = mapControllerRef.current;
              if (controller) {
                controller.flyTo({
                  center: [loc.lng, loc.lat],
                  zoom: 14,
                });
              }
            }
          }
        });

        graph.on('canvas:click', () => {
          setSelectedNodeId(null);
          setKgSelectedNodeId(null);
        });

        // After layout, capture node positions for map linking
        graph.on('afterlayout', () => {
          zoomLevelRef.current = 1;
          const internals = graph as KgGraphInternals | null;
          if (internals) void internals.draw();

          // Capture node screen positions from G6 internal model
          const positions = new Map<string, { x: number; y: number }>();
          const nodes = internals?.getNodes?.() || [];
          nodes.forEach((node) => {
            const id = node.getId?.() || node.cfg?.data?.id;
            if (id) {
              const attrs = node.getAttributes?.() || node.attrs || {};
              if (attrs.x != null && attrs.y != null) {
                positions.set(id, { x: attrs.x, y: attrs.y });
              }
            }
          });
          nodePositionsRef.current = positions;
        });

        // Zoom-based dynamic label visibility via style functions + draw()
        const handleZoom = (e: IViewportEvent) => {
          if (!graph) return;
          const zoomFromEvent = e?.data?.scale;
          if (zoomFromEvent != null) {
            zoomLevelRef.current = zoomFromEvent;
          }
          // Force G6 to re-render so style functions re-evaluate with new zoom
          void graph.draw();
        };

        // G6 v5 fires 'aftertransform' on zoom
        graph.on('aftertransform', handleZoom);


        graphRef.current = graph;
      } catch (err) {
        console.error('Knowledge graph initialization failed:', err);
        if (graph) {
          graph.destroy();
        }
      }
    };

    // Start polling
    rafIds.push(requestAnimationFrame(tryInit));

    return () => {
      initialized = false;
      rafIds.forEach(cancelAnimationFrame);
      if (graphRef.current) {
        graphRef.current.destroy();
        graphRef.current = null;
      }
    };
  }, [knowledgegraph, displayedNodes, displayedEdges, colors, nodeMap, mapControllerRef, setKgSelectedNodeId]);

  // Update selection highlight (G6 v5 has incomplete TS types for the internal
  // element handles, so use a local structural type)
  useEffect(() => {
    const graph = graphRef.current as KgGraphInternals | null;
    if (!graph) return;

    // Clear all highlights - reset all nodes and edges
    const nodes = graph.getNodes?.() || [];
    nodes.forEach((node) => {
      const model: { id?: string; source?: string; target?: string } = node.getData?.() || node.cfg || {};
      const nodeId = model?.id;
      const kgNode = nodeId ? nodeMap.get(nodeId) : undefined;
      const color = getNodeColor(kgNode, colors);
      node.updateStyle?.({
        fill: color,
        stroke: '#fff',
        lineWidth: 2,
        shadowColor: 'transparent',
        shadowBlur: 0,
        opacity: selectedNodeId ? 0.2 : 1,
      });
    });

    const edges = graph.getEdges?.() || [];
    edges.forEach((edge) => {
      edge.updateStyle?.({
        stroke: '#a0a0a0',
        lineWidth: 1,
      });
    });

    if (selectedNodeId) {
      // Highlight selected node
      const selectedNodeItem = graph.findById?.(selectedNodeId) || graph.getElementByID?.(selectedNodeId);
      if (selectedNodeItem) {
        selectedNodeItem.updateStyle?.({
          stroke: '#f00',
          lineWidth: 3,
          shadowColor: '#f00',
          shadowBlur: 10,
          opacity: 1,
        });
      }

      // Highlight connected edges and nodes
      const connectedNodeIds = new Set<string>();
      connectedNodeIds.add(selectedNodeId);
      edges.forEach((edge) => {
        const model: { id?: string; source?: string; target?: string } = edge.getData?.() || edge.cfg || {};
        if (model.source === selectedNodeId || model.target === selectedNodeId) {
          edge.updateStyle?.({
            stroke: '#5470c6',
            lineWidth: 2,
          });
          if (model.source) connectedNodeIds.add(model.source);
          if (model.target) connectedNodeIds.add(model.target);
        }
      });

      // Restore connected nodes opacity
      connectedNodeIds.forEach((id) => {
        const node = graph.findById?.(id) || graph.getElementByID?.(id);
        if (node) {
          node.updateStyle?.({
            opacity: 1,
          });
        }
      });
    }
  }, [selectedNodeId, colors, nodeMap]);

  // Re-fit the G6 graph when panel dimensions change. During a splitter drag we
  // only resize (no fitView) so the graph doesn't jump on every pointermove; the
  // splitter's pointerup re-fits once.
  useEffect(() => {
    if (graphRef.current) {
      void graphRef.current.resize();
      if (!isSplitterDraggingRef.current) {
        void graphRef.current.fitView();
      }
    }
  }, [panelWidth, panelHeight, graphHeight]);

  const handleClose = useCallback(() => {
    setVisible(false);
    setSelectedNodeId(null);
  }, [setVisible]);

  if (!visible || !knowledgegraph) {
    return null;
  }

  return (
    <div
      ref={panelRef}
      className="absolute z-100 rounded-lg border bg-background/95 backdrop-blur-md shadow-xl flex flex-col"
      style={{
        width: panelWidth,
        height: panelHeight,
        left: `${position.left}px`,
        top: `${position.top}px`,
        touchAction: 'none',
      }}
    >
      {/* Drag handle / Header */}
      <div
        className="flex items-center justify-between p-2 border-b shrink-0 cursor-grab touch-none"
        onPointerDown={handleDragStart}
      >
        <div className="flex items-center gap-2">
          <GripVertical className="h-3 w-3 text-muted-foreground" />
          <Network className="h-4 w-4" />
          <span className="text-xs font-semibold truncate max-w-50">
            {knowledgegraph.title || t('knowledgeGraph.title', 'Knowledge Graph')}
          </span>
        </div>
        <div className="flex items-center gap-0.5">
          <Button
            variant="ghost"
            size="sm"
            className="h-6 w-6 p-0"
            onClick={(e) => {
              e.stopPropagation();
              setKgMapLinkEnabled(!kgMapLinkEnabled);
            }}
            title={kgMapLinkEnabled ? "Disable KG-Map linking" : "Enable KG-Map linking"}
          >
            {kgMapLinkEnabled ? <Link className="h-3.5 w-3.5 text-primary" /> : <Link2Off className="h-3.5 w-3.5" />}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 w-6 p-0"
            onClick={(e) => {
              e.stopPropagation();
              setCollapsed((c) => !c);
            }}
          >
            {collapsed ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 w-6 p-0"
            aria-label={t('common.close', 'Close')}
            onClick={(e) => {
              e.stopPropagation();
              handleClose();
            }}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {!collapsed && (
        <>
          {/* G6 graph container */}
          <div className="shrink-0 relative">
            <div
              ref={containerRef}
              className="w-full bg-muted/20"
              style={{ height: graphHeight }}
            />

            {/* Legend */}
            <div className="absolute top-2 start-2 bg-background/80 backdrop-blur-sm rounded-md p-2 text-[10px]">
              {Object.entries(nodesByCategory).map(([category]) => {
                const shape = CATEGORY_SHAPES[category] || 'circle';
                const color = colors[category] || "#888";
                return (
                  <div key={category} className="flex items-center gap-1.5 mb-0.5 last:mb-0">
                    <svg width="12" height="12" viewBox="0 0 12 12">
                      {shape === 'circle' && <circle cx="6" cy="6" r="5" fill={color} />}
                      {shape === 'rect' && <rect x="1" y="1" width="10" height="10" fill={color} />}
                      {shape === 'diamond' && <polygon points="6,1 11,6 6,11 1,6" fill={color} />}
                      {shape === 'ellipse' && <ellipse cx="6" cy="6" rx="5" ry="3" fill={color} />}
                      {shape === 'hexagon' && <polygon points="6,1 10,3 10,9 6,11 2,9 2,3" fill={color} />}
                      {shape === 'triangle' && <polygon points="6,1 11,11 1,11" fill={color} />}
                      {shape === 'star' && <polygon points="6,1 7.5,4.5 11,4.5 8,7 9.5,11 6,8.5 2.5,11 4,7 1,4.5 4.5,4.5" fill={color} />}
                    </svg>
                    <span className="text-muted-foreground">{category}</span>
                  </div>
                );
              })}
              {/* Georeferenced LOCATION indicator */}
              {nodesByCategory.LOCATION && nodesByCategory.LOCATION.some(n => hasGeoLocation(n)) && (
                <div className="flex items-center gap-1.5 mb-0.5 last:mb-0">
                  <svg width="12" height="12" viewBox="0 0 12 12">
                    <circle cx="6" cy="6" r="5" fill={LOCATION_GEOREF_COLOR} />
                  </svg>
                  <span className="text-muted-foreground">LOCATION (geo)</span>
                </div>
              )}
            </div>
          </div>

          {/* Horizontal splitter: drag to resize graph vs data list */}
          <div
            className="flex items-center justify-center h-2 cursor-ns-resize hover:bg-primary/40 active:bg-primary/60 shrink-0 transition-colors"
            style={{ touchAction: 'none' }}
            onPointerDown={handleSplitterDragStart}
            title={t('knowledgeGraph.resizeGraph', 'Drag to resize graph / data split')}
          >
            <GripHorizontal className="h-3 w-4 text-muted-foreground/50" />
          </div>

          {/* Summary bar */}
          <div className="text-[10px] text-muted-foreground px-2 py-1 border-b shrink-0 flex items-center justify-between">
            <span>
              {knowledgegraph.nodes.length} {t('knowledgeGraph.common.nodes', 'nodes')} · {knowledgegraph.edges.length} {t('knowledgeGraph.common.edges', 'edges')}
            </span>
            <span className="text-muted-foreground/60">
              {t('knowledgeGraph.interactionHint', 'Drag nodes to rearrange · Scroll to zoom · Click to select')}
            </span>
          </div>

          {/* Tabs bar */}
          {!selectedNode && (
            <div className="flex gap-0 border-b shrink-0 overflow-x-auto">
              {Object.entries(nodesByCategory).map(([category, nodes]) => {
                const isActive = activeCategory === category;
                const tabColor =
                  category === "LOCATION" && nodes.some(n => hasGeoLocation(n))
                    ? LOCATION_GEOREF_COLOR
                    : colors[category] || "#888";
                return (
                  <button
                    key={category}
                    className={`flex items-center gap-1 px-3 py-1.5 text-[11px] font-medium whitespace-nowrap border-b-2 transition-colors ${
                      isActive ? 'border-b-primary text-foreground' : 'border-b-transparent text-muted-foreground hover:text-foreground'
                    }`}
                    style={isActive ? { borderBottomColor: tabColor } : {}}
                    onClick={() => setActiveCategory(category)}
                  >
                    <span
                      className="inline-block w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: tabColor }}
                    />
                    {category}
                    <span className="text-[10px] text-muted-foreground/60">
                      {nodes.length}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Body - Node details or list */}
          <ScrollArea
            className="p-2 flex-1 min-h-0"
            style={{ touchAction: 'auto' }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            {selectedNode ? (
              <div className="space-y-2">
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-[11px] h-6"
                  onClick={() => setSelectedNodeId(null)}
                >
                  ← {t('knowledgeGraph.common.back', '← Back')}
                </Button>
                <div className="flex items-center gap-1.5">
                  <span
                    className="inline-block w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: getNodeColor(selectedNode, colors) }}
                  />
                  <strong className="text-xs">{selectedNode.label}</strong>
                  <span className="text-[10px] text-muted-foreground">
                    ({selectedNode.category})
                  </span>
                  <span className="text-[10px] text-muted-foreground ms-auto">
                    ×{selectedNode.frequency}
                  </span>
                </div>
                {selectedNode.geoRefs?.[0]?.location && (
                  <div className="text-[10px] text-muted-foreground">
                    📍 {selectedNode.geoRefs[0].location.lng.toFixed(4)},{' '}
                    {selectedNode.geoRefs[0].location.lat.toFixed(4)}
                  </div>
                )}
                {connectedEdges.length > 0 && (
                  <div>
                    <div className="text-[10px] font-medium mb-1">
                      {t('knowledgeGraph.tabs.edges', 'Edges')} ({connectedEdges.length})
                    </div>
                    {connectedEdges.map((edge) => {
                      const otherId =
                        edge.sourceId === selectedNodeId ? edge.targetId : edge.sourceId;
                      const otherNode = nodeMap.get(otherId);
                      return (
                        <button
                          key={edge.id}
                          className="text-[10px] text-start w-full p-0.5 rounded hover:bg-muted truncate"
                          onClick={() => setSelectedNodeId(otherId)}
                        >
                          <span className="text-muted-foreground">{edge.type}</span>: {edge.label}
                          {otherNode ? ` → ${otherNode.label}` : ""}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : activeCategory && nodesByCategory[activeCategory] ? (
              <div className="space-y-0.5">
                {nodesByCategory[activeCategory].map((node) => {
                  const geoLocation = node.geoRefs?.[0]?.location;
                  return (
                    <button
                      key={node.id}
                      className="text-[11px] text-start w-full p-1 rounded hover:bg-muted truncate flex items-center gap-1"
                      onClick={() => {
                        setSelectedNodeId(node.id);
                        if (geoLocation) {
                          const controller = mapControllerRef.current;
                          if (controller) {
                            controller.flyTo({
                              center: [geoLocation.lng, geoLocation.lat],
                              zoom: 14,
                            });
                          }
                        }
                      }}
                    >
                      {geoLocation && <span title="Has geographic location">📍</span>}
                      <span className="flex-1 truncate">{node.label}</span>
                      <span className="text-muted-foreground text-[10px] shrink-0">×{node.frequency}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="text-[11px] text-muted-foreground text-center py-8">
                {t('knowledgeGraph.selectCategory', 'Select a category above to view nodes')}
              </div>
            )}
          </ScrollArea>
      </>
      )}

      {/* Resize handles: 4 edges + 4 corners (bounding-box model) */}
      <div className="absolute top-0 bottom-0 start-0 w-1 cursor-ew-resize" style={{ zIndex: 200 }} onPointerDown={handleResizeStart("left")} title={t('knowledgeGraph.resizeWidth', 'Drag to resize width')} />
      <div className="absolute top-0 bottom-0 end-0 w-1 cursor-ew-resize" style={{ zIndex: 200 }} onPointerDown={handleResizeStart("right")} title={t('knowledgeGraph.resizeWidth', 'Drag to resize width')} />
      <div className="absolute top-0 start-0 end-0 h-1 cursor-ns-resize" style={{ zIndex: 200 }} onPointerDown={handleResizeStart("top")} title={t('knowledgeGraph.resizeHeight', 'Drag to resize height')} />
      <div className="absolute bottom-0 start-0 end-0 h-1 cursor-ns-resize" style={{ zIndex: 200 }} onPointerDown={handleResizeStart("bottom")} title={t('knowledgeGraph.resizeHeight', 'Drag to resize height')} />
      <div className="absolute top-0 start-0 w-3 h-3 cursor-nwse-resize" style={{ zIndex: 200 }} onPointerDown={handleResizeStart("top-left")} title={t('knowledgeGraph.resizeCorner', 'Drag corner to resize')} />
      <div className="absolute top-0 end-0 w-3 h-3 cursor-nesw-resize" style={{ zIndex: 200 }} onPointerDown={handleResizeStart("top-right")} title={t('knowledgeGraph.resizeCorner', 'Drag corner to resize')} />
      <div className="absolute bottom-0 start-0 w-3 h-3 cursor-nesw-resize" style={{ zIndex: 200 }} onPointerDown={handleResizeStart("bottom-left")} title={t('knowledgeGraph.resizeCorner', 'Drag corner to resize')} />
      <div className="absolute bottom-0 end-0 w-3 h-3 cursor-nwse-resize" style={{ zIndex: 200 }} onPointerDown={handleResizeStart("bottom-right")} title={t('knowledgeGraph.resizeCorner', 'Drag corner to resize')} />

      {/* Map link overlay (rendered inside the panel so it has access to refs) */}
      {kgMapLinkEnabled && (
        <KnowledgeGraphMapLinks
          mapControllerRef={mapControllerRef}
          getPanelRect={getPanelRect}
          getNodePosition={getNodePosition}
        />
      )}
    </div>
  );
}

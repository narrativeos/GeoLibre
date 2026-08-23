import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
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
import type { MapController } from "@geolibre/map";
import { Button, ScrollArea } from "@geolibre/ui";
import { GripVertical, Network, X, ChevronUp, ChevronDown, Link, Link2Off } from "lucide-react";
import { Graph } from "@antv/g6";
import { KnowledgeGraphMapLinks } from "./KnowledgeGraphMapLinks";
import { clamp } from "../../lib/clamp";
import { PANEL_RESIZE_END_EVENT, PANEL_RESIZE_START_EVENT } from "../../lib/panel-resize";

interface KnowledgeGraphVizProps {
  mapControllerRef: React.RefObject<MapController | null>;
}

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

/** Manual-resize clamps (px). */
const MIN_PANEL_WIDTH = 400;
const MAX_PANEL_WIDTH = 1200;
const DEFAULT_PANEL_WIDTH = 680;
const MIN_PANEL_HEIGHT = 300;
const DEFAULT_PANEL_HEIGHT = 520;

/** Graph / data split clamps (px). */
const MIN_GRAPH_HEIGHT = 150;
const MIN_DATA_HEIGHT = 100;
const DEFAULT_GRAPH_HEIGHT = 340;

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

  // Draggable panel position
  const EDGE_MARGIN = 12;
  const [position, setPosition] = useState<{ right: number; bottom: number }>(() => ({
    right: EDGE_MARGIN,
    bottom: EDGE_MARGIN,
  }));
  const panelRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const graphRef = useRef<Graph | null>(null);
  const zoomLevelRef = useRef<number>(1);
  const isDraggingRef = useRef(false);
  const panelHeightRef = useRef(panelHeight);
  panelHeightRef.current = panelHeight;

  // --- Drag to reposition the panel ---
  const handleDragStart = (event: ReactPointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    const startRight = position.right;
    const startBottom = position.bottom;
    isDraggingRef.current = true;
    const onMove = (e: PointerEvent) => {
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const shellRect = document.body.getBoundingClientRect();
      const newRight = clamp(startRight - dx, EDGE_MARGIN, shellRect.width - panelWidth - EDGE_MARGIN);
      const newBottom = clamp(startBottom - dy, EDGE_MARGIN, shellRect.height - panelHeight - EDGE_MARGIN);
      setPosition({ right: newRight, bottom: newBottom });
    };
    const onUp = () => {
      isDraggingRef.current = false;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // --- Corner resize (width + height) ---
  const handleCornerResizeStart = (event: ReactPointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    const startW = panelWidth;
    const startH = panelHeight;
    const startRight = position.right;
    const startBottom = position.bottom;
    window.dispatchEvent(new CustomEvent(PANEL_RESIZE_START_EVENT));
    const onMove = (e: PointerEvent) => {
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const shellRect = document.body.getBoundingClientRect();
      const newW = clamp(startW + dx, MIN_PANEL_WIDTH, Math.min(MAX_PANEL_WIDTH, shellRect.width - EDGE_MARGIN * 2));
      const newH = clamp(startH + dy, MIN_PANEL_HEIGHT, shellRect.height - EDGE_MARGIN * 2);
      // Keep top-left corner fixed: as width/height increase, move right/bottom offset outward
      const newRight = clamp(startRight - (newW - startW), EDGE_MARGIN, shellRect.width - newW - EDGE_MARGIN);
      const newBottom = clamp(startBottom - (newH - startH), EDGE_MARGIN, shellRect.height - newH - EDGE_MARGIN);
      setPanelWidth(newW);
      setPanelHeight(newH);
      setPosition({ right: newRight, bottom: newBottom });
    };
    const onUp = () => {
      window.dispatchEvent(new CustomEvent(PANEL_RESIZE_END_EVENT));
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // --- Right-edge resize (width only) ---
  const handleRightEdgeResizeStart = (event: ReactPointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startW = panelWidth;
    const startRight = position.right;
    window.dispatchEvent(new CustomEvent(PANEL_RESIZE_START_EVENT));
    const onMove = (e: PointerEvent) => {
      const dx = e.clientX - startX;
      const shellRect = document.body.getBoundingClientRect();
      const newW = clamp(startW + dx, MIN_PANEL_WIDTH, Math.min(MAX_PANEL_WIDTH, shellRect.width - EDGE_MARGIN * 2));
      // Keep top-left corner fixed: as width increases, move right offset outward
      const newRight = clamp(startRight - (newW - startW), EDGE_MARGIN, shellRect.width - newW - EDGE_MARGIN);
      setPanelWidth(newW);
      setPosition({ right: newRight, bottom: position.bottom });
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
    const onMove = (e: PointerEvent) => {
      const dy = e.clientY - startY;
      const maxH = panelHeightRef.current - MIN_DATA_HEIGHT - 80;
      const newH = clamp(startGraphH + dy, MIN_GRAPH_HEIGHT, maxH);
      setGraphHeight(newH);
    };
    const onUp = () => {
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
            type: (d: any) => {
              const cat = d?.data?.category || d?.category;
              return CATEGORY_SHAPES[cat] || 'circle';
            },
            style: {
              fill: (d: any) => {
                const nodeId = d?.data?.id || d?.id;
                const kgNode = nodeId ? nodeMap.get(nodeId) : undefined;
                return getNodeColor(kgNode, colors);
              },
              stroke: (d: any) => {
                const freq = d?.data?.frequency || d?.frequency || 1;
                return freq > 10 ? '#333' : '#fff';
              },
              lineWidth: (d: any) => {
                const freq = d?.data?.frequency || d?.frequency || 1;
                return freq > 10 ? 2 : 1;
              },
              radius: (d: any) => {
                const freq = d?.data?.frequency || d?.frequency || 1;
                return Math.max(4, Math.min(15, Math.log(freq + 1) * 5));
              },
              // G6 v5 label properties (from BaseNodeStyleProps)
              label: true,
              labelText: (d: any) => {
                const text = d?.data?.label || d?.data?.id || d?.label || '';
                if (!text && Math.random() < 0.05) {
                  console.log('[KG] labelText d:', JSON.stringify(d));
                }
                return text;
              },
              labelFontSize: (d: any) => {
                const freq = d?.data?.frequency || d?.frequency || 0;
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
              stroke: (d: any) => {
                const source = d?.data?.source;
                const target = d?.data?.target;
                const sourceNode = displayedNodes.find(n => n.id === source);
                const targetNode = displayedNodes.find(n => n.id === target);
                if ((sourceNode?.frequency || 0) > 5 && (targetNode?.frequency || 0) > 5) {
                  return '#666';
                }
                return '#ccc';
              },
              lineWidth: (d: any) => {
                const source = d?.data?.source;
                const target = d?.data?.target;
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
              radius: (d: any) => {
                const freq = d?.data?.frequency || d?.frequency || 1;
                return Math.max(8, Math.min(25, Math.log(freq + 1) * 5));
              },
            },
            linkDistance: (d: any) => {
              const source = d?.data?.source;
              const target = d?.data?.target;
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

        graph.render();

        graph.on('node:click', (e: any) => {
          const nodeId = e.target?.getId?.() || e.target?.attr?.('id');
          const kgNode = nodeMap.get(nodeId);
          if (kgNode) {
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
          (graph as any).draw?.();

          // Capture node screen positions from G6 internal model
          const positions = new Map<string, { x: number; y: number }>();
          const g = graph as any;
          const nodes = g.getNodes?.() || [];
          nodes.forEach((node: any) => {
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
        const handleZoom = (e: any) => {
          if (!graph) return;
          const zoomFromEvent = e?.data?.scale;
          if (zoomFromEvent != null) {
            zoomLevelRef.current = zoomFromEvent;
          }
          // Force G6 to re-render so style functions re-evaluate with new zoom
          (graph as any).draw?.();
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
  }, [knowledgegraph, displayedNodes, displayedEdges, colors, nodeMap, mapControllerRef]);

  // Update selection highlight (G6 v5 has incomplete TS types, use any)
  useEffect(() => {
    const graph = graphRef.current as any;
    if (!graph) return;

    // Clear all highlights - reset all nodes and edges
    const nodes = graph.getNodes?.() || [];
    nodes.forEach((node: any) => {
      const model = node.getData?.() || node.cfg || {};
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
    edges.forEach((edge: any) => {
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
      edges.forEach((edge: any) => {
        const model = edge.getData?.() || edge.cfg || {};
        if (model.source === selectedNodeId || model.target === selectedNodeId) {
          edge.updateStyle?.({
            stroke: '#5470c6',
            lineWidth: 2,
          });
          connectedNodeIds.add(model.source);
          connectedNodeIds.add(model.target);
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

  // Re-fit the G6 graph when panel dimensions change.
  useEffect(() => {
    if (graphRef.current) {
      graphRef.current.resize();
      graphRef.current.fitView();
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
        right: `${position.right}px`,
        bottom: `${position.bottom}px`,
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
            <div className="absolute top-2 left-2 bg-background/80 backdrop-blur-sm rounded-md p-2 text-[10px]">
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
            className="h-1 cursor-ns-resize hover:bg-primary/40 active:bg-primary/60 shrink-0"
            style={{ touchAction: 'none' }}
            onPointerDown={handleSplitterDragStart}
            title={t('knowledgeGraph.resizeGraph', 'Drag to resize graph / data split')}
          />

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
                  <span className="text-[10px] text-muted-foreground ml-auto">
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
                          className="text-[10px] text-left w-full p-0.5 rounded hover:bg-muted truncate"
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
                      className="text-[11px] text-left w-full p-1 rounded hover:bg-muted truncate flex items-center gap-1"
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

      {/* Resize handles */}
      {/* Right-edge handle: width only */}
      <div
        className="absolute top-0 bottom-0 right-0 w-1 cursor-ew-resize"
        style={{ zIndex: 200 }}
        onPointerDown={handleRightEdgeResizeStart}
        title={t('knowledgeGraph.resizeWidth', 'Drag to resize width')}
      />
      {/* Bottom-right corner handle: width + height */}
      <div
        className="absolute bottom-0 right-0 w-3 h-3 cursor-nwse-resize"
        style={{ zIndex: 200 }}
        onPointerDown={handleCornerResizeStart}
        title={t('knowledgeGraph.resizeCorner', 'Drag corner to resize')}
      />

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

import { type PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useAppStore,
  type KGEdge,
  type KGNode,
} from "@geolibre/core";
import type { MapController } from "@geolibre/map";
import { Button, ScrollArea } from "@geolibre/ui";
import { GripVertical, Network, X, ChevronUp, ChevronDown } from "lucide-react";

interface KnowledgeGraphVizProps {
  mapControllerRef: React.RefObject<MapController | null>;
}

const CATEGORY_COLORS: Record<string, string> = {
  LOCATION: "#4CAF50",
  ORGANIZATION: "#2196F3",
  PERSON: "#FF9800",
  EVENT: "#9C27B0",
  CONCEPT: "#607D8B",
  ARTIFACT: "#795548",
  TIME: "#00BCD4",
};

interface GraphNodePosition {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  label: string;
  category: string;
  radius: number;
}

/**
 * Simple force-directed layout simulation for the knowledge graph.
 */
function simulateLayout(
  nodes: KGNode[],
  edges: KGEdge[],
  width: number,
  height: number,
  iterations: number = 200
): GraphNodePosition[] {
  const nodeMap = new Map<string, number>();
  nodes.forEach((n, i) => nodeMap.set(n.id, i));

  const positions: GraphNodePosition[] = nodes.map((n, i) => ({
    id: n.id,
    x: width / 2 + (Math.random() - 0.5) * width * 0.8,
    y: height / 2 + (Math.random() - 0.5) * height * 0.8,
    vx: 0,
    vy: 0,
    label: n.label,
    category: n.category,
    radius: Math.max(4, Math.min(12, 4 + n.frequency * 2)),
  }));

  const k = Math.sqrt((width * height) / nodes.length) * 0.6;

  for (let iter = 0; iter < iterations; iter++) {
    const temperature = (1 - iter / iterations) * 10;

    // Repulsive forces between all nodes
    for (let i = 0; i < positions.length; i++) {
      for (let j = i + 1; j < positions.length; j++) {
        let dx = positions[i].x - positions[j].x;
        let dy = positions[i].y - positions[j].y;
        let dist = Math.sqrt(dx * dx + dy * dy) || 1;
        let force = (k * k) / dist;
        let fx = (dx / dist) * force;
        let fy = (dy / dist) * force;
        positions[i].vx += fx;
        positions[i].vy += fy;
        positions[j].vx -= fx;
        positions[j].vy -= fy;
      }
    }

    // Attractive forces along edges
    for (const edge of edges) {
      const sourceIdx = nodeMap.get(edge.sourceId);
      const targetIdx = nodeMap.get(edge.targetId);
      if (sourceIdx === undefined || targetIdx === undefined) continue;

      let dx = positions[targetIdx].x - positions[sourceIdx].x;
      let dy = positions[targetIdx].y - positions[sourceIdx].y;
      let dist = Math.sqrt(dx * dx + dy * dy) || 1;
      let force = (dist * dist) / k;
      let fx = (dx / dist) * force;
      let fy = (dy / dist) * force;
      positions[sourceIdx].vx += fx;
      positions[sourceIdx].vy += fy;
      positions[targetIdx].vx -= fx;
      positions[targetIdx].vy -= fy;
    }

    // Gravity toward center
    for (const p of positions) {
      let dx = width / 2 - p.x;
      let dy = height / 2 - p.y;
      p.vx += dx * 0.01;
      p.vy += dy * 0.01;
    }

    // Apply velocities with temperature cooling
    for (const p of positions) {
      p.vx = Math.max(-temperature, Math.min(temperature, p.vx));
      p.vy = Math.max(-temperature, Math.min(temperature, p.vy));
      p.x += p.vx;
      p.y += p.vy;
      // Keep within bounds
      p.x = Math.max(p.radius, Math.min(width - p.radius, p.x));
      p.y = Math.max(p.radius, Math.min(height - p.radius, p.y));
      p.vx = 0;
      p.vy = 0;
    }
  }

  return positions;
}

/**
 * On-map floating panel for the knowledge graph visualization,
 * toggled from the Controls menu.
 *
 * Renders as a draggable overlay on top of the map canvas, allowing users
 * to browse the graph as a visual navigation preview while still interacting
 * with the map underneath.
 */
export function KnowledgeGraphViz({ mapControllerRef }: KnowledgeGraphVizProps) {
  const { t } = useTranslation();
  const visible = useAppStore((s) => s.ui.knowledgegraphVizEnabled);
  const setVisible = useAppStore((s) => s.setKnowledgegraphVizEnabled);
  const knowledgegraph = useAppStore((s) => s.knowledgegraph);

  const [collapsed, setCollapsed] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  // Draggable position state — anchored to the map <main> container (absolute positioning).
  // Position is expressed as distance from the right/bottom edges (right-bottom corner).
  const EDGE_MARGIN = 12;
  const PANEL_WIDTH = 320;
  const [position, setPosition] = useState<{ right: number; bottom: number }>(() => ({
    right: EDGE_MARGIN,
    bottom: EDGE_MARGIN,
  }));
  const panelRef = useRef<HTMLDivElement>(null);

  // Canvas for graph visualization
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const graphPositionsRef = useRef<GraphNodePosition[]>([]);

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

  // Draw the graph on canvas
  const drawGraph = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !knowledgegraph) return;
    
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const positions = graphPositionsRef.current;
    const nodePosMap = new Map<string, GraphNodePosition>();
    positions.forEach(p => nodePosMap.set(p.id, p));

    // Clear canvas
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Draw edges
    for (const edge of knowledgegraph.edges) {
      const source = nodePosMap.get(edge.sourceId);
      const target = nodePosMap.get(edge.targetId);
      if (!source || !target) continue;

      const isHighlighted = selectedNodeId && 
        (edge.sourceId === selectedNodeId || edge.targetId === selectedNodeId);

      ctx.beginPath();
      ctx.moveTo(source.x, source.y);
      ctx.lineTo(target.x, target.y);
      ctx.strokeStyle = isHighlighted ? 'rgba(99, 102, 241, 0.8)' : 'rgba(148, 163, 184, 0.3)';
      ctx.lineWidth = isHighlighted ? 2 : 1;
      ctx.stroke();

      // Draw edge label if highlighted
      if (isHighlighted && edge.label) {
        const midX = (source.x + target.x) / 2;
        const midY = (source.y + target.y) / 2;
        ctx.font = '9px sans-serif';
        ctx.fillStyle = 'rgba(99, 102, 241, 0.9)';
        ctx.textAlign = 'center';
        ctx.fillText(edge.label, midX, midY - 4);
      }
    }

    // Draw nodes
    for (const pos of positions) {
      const node = nodeMap.get(pos.id);
      if (!node) continue;

      const isHighlighted = selectedNodeId === pos.id;
      const color = colors[pos.category] || '#888';

      // Node glow for highlighted
      if (isHighlighted) {
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, pos.radius + 4, 0, Math.PI * 2);
        ctx.fillStyle = `${color}40`;
        ctx.fill();
      }

      // Node circle
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, pos.radius, 0, Math.PI * 2);
      ctx.fillStyle = isHighlighted ? color : `${color}CC`;
      ctx.fill();
      
      if (isHighlighted) {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      // Node label
      ctx.font = `${isHighlighted ? 'bold ' : ''}10px sans-serif`;
      ctx.fillStyle = isHighlighted ? '#fff' : 'rgba(255, 255, 255, 0.8)';
      ctx.textAlign = 'center';
      ctx.fillText(pos.label, pos.x, pos.y + pos.radius + 12);
    }
  }, [knowledgegraph, selectedNodeId, nodeMap, colors]);

  // Simulate graph layout when data changes
  useEffect(() => {
    if (!knowledgegraph || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const width = canvas.width;
    const height = canvas.height;
    
    graphPositionsRef.current = simulateLayout(
      knowledgegraph.nodes,
      knowledgegraph.edges,
      width,
      height
    );
    
    drawGraph();
  }, [knowledgegraph, drawGraph]);

  // Drag with Pointer Capture, clamped to the parent <main> container bounds
  // (matches SunPanel / FloatingPanels pattern). Position is from right/bottom edges.
  const handleDragStart = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button,input")) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startY = event.clientY;
    const origin = { right: position.right, bottom: position.bottom };

    const handleMove = (move: PointerEvent) => {
      const card = handle.parentElement;
      const bounds = card?.parentElement?.getBoundingClientRect();
      const containerWidth = bounds?.width ?? window.innerWidth;
      const containerHeight = bounds?.height ?? window.innerHeight;
      const cardWidth = card?.getBoundingClientRect().width ?? PANEL_WIDTH;
      const cardHeight = card?.getBoundingClientRect().height ?? 80;
      // Convert from right/bottom to left/top for clamping calculation
      const currentLeft = containerWidth - cardWidth - origin.right;
      const currentTop = containerHeight - cardHeight - origin.bottom;
      const clampedLeft = clamp(currentLeft + (move.clientX - startX), EDGE_MARGIN, containerWidth - cardWidth - EDGE_MARGIN);
      const clampedTop = clamp(currentTop + (move.clientY - startY), EDGE_MARGIN, containerHeight - cardHeight - EDGE_MARGIN);
      // Convert back to right/bottom
      setPosition({
        right: containerWidth - cardWidth - clampedLeft,
        bottom: containerHeight - cardHeight - clampedTop,
      });
    };

    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

    const handleUp = () => {
      handle.releasePointerCapture(event.pointerId);
      handle.removeEventListener("pointermove", handleMove);
      handle.removeEventListener("pointerup", handleUp);
      handle.removeEventListener("pointercancel", handleUp);
    };

    handle.addEventListener("pointermove", handleMove);
    handle.addEventListener("pointerup", handleUp);
    handle.addEventListener("pointercancel", handleUp);
  }, [position]);

  const handleClickNode = useCallback(
    (node: KGNode) => {
      setSelectedNodeId(node.id);
      if (node.geoRefs && node.geoRefs.length > 0 && node.geoRefs[0].location) {
        const loc = node.geoRefs[0].location;
        const controller = mapControllerRef.current;
        if (controller) {
          controller.flyTo({
            center: [loc.lng, loc.lat],
            zoom: 14,
          });
        }
      }
    },
    [mapControllerRef],
  );

  const handleClose = useCallback(() => {
    setVisible(false);
    setSelectedNodeId(null);
  }, [setVisible]);

  if (!visible || !knowledgegraph) {
    if (knowledgegraph) {
      console.log("[KG] KnowledgeGraphViz: has data but not visible, not rendering");
    }
    return null;
  }
  console.log("[KG] KnowledgeGraphViz: rendering - title:", knowledgegraph.title, "nodes:", knowledgegraph.nodes.length, "edges:", knowledgegraph.edges.length);

  return (
    <div
      ref={panelRef}
      className="absolute z-30 w-[320px] max-h-[80vh] rounded-lg border bg-background/90 backdrop-blur-md shadow-xl flex flex-col"
      style={{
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
        <div className="flex items-center gap-1.5">
          <GripVertical className="h-3 w-3 text-muted-foreground" />
          <Network className="h-4 w-4" />
          <span className="text-xs font-semibold truncate max-w-[160px]">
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
          {/* Graph visualization canvas */}
          <div className="border-b shrink-0">
            <canvas
              ref={canvasRef}
              width={288}
              height={180}
              className="w-full h-[180px] bg-muted/30"
            />
          </div>

          {/* Summary bar */}
          <div className="text-[10px] text-muted-foreground px-2 py-1 border-b shrink-0">
            {knowledgegraph.nodes.length} {t('knowledgeGraph.nodes', 'nodes')} · {knowledgegraph.edges.length} {t('knowledgeGraph.edges', 'edges')}
          </div>

          {/* Body */}
          <ScrollArea className="flex-1 p-2 min-h-[200px] max-h-[300px]">
            {selectedNode ? (
              <div className="space-y-2">
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-[11px] h-6"
                  onClick={() => setSelectedNodeId(null)}
                >
                  ← {t('knowledgeGraph.backToList', 'Back to list')}
                </Button>
                <div className="flex items-center gap-1.5">
                  <span
                    className="inline-block w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: colors[selectedNode.category] || "#888" }}
                  />
                  <strong className="text-xs">{selectedNode.label}</strong>
                  <span className="text-[10px] text-muted-foreground">
                    ({selectedNode.category})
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
                      {t('knowledgeGraph.edges', 'Edges')} ({connectedEdges.length})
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
            ) : (
              <div className="space-y-2">
                {Object.entries(nodesByCategory).map(([category, nodes]) => (
                  <div key={category}>
                    <div className="flex items-center gap-1.5 mb-0.5">
                      <span
                        className="inline-block w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: colors[category] || "#888" }}
                      />
                      <span className="text-[10px] font-medium">
                        {category} ({nodes.length})
                      </span>
                    </div>
                    <div className="space-y-0.5 ms-4">
                      {nodes.map((node) => (
                        <button
                          key={node.id}
                          className="text-[11px] text-left w-full p-0.5 rounded hover:bg-muted truncate"
                          onClick={() => handleClickNode(node)}
                        >
                          {node.label}
                          <span className="text-muted-foreground ms-1">×{node.frequency}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </ScrollArea>
        </>
      )}
    </div>
  );
}
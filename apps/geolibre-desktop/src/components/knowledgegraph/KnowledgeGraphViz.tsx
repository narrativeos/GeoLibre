import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useAppStore,
  type KGEdge,
  type KGNode,
} from "@geolibre/core";
import type { MapController } from "@geolibre/map";
import { Button, ScrollArea } from "@geolibre/ui";
import { GripVertical, Network, X, ChevronUp, ChevronDown, ZoomIn, ZoomOut, RotateCcw } from "lucide-react";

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
  pinned: boolean;
}

interface ViewTransform {
  offsetX: number;
  offsetY: number;
  scale: number;
}

/**
 * Simple force-directed layout simulation for the knowledge graph.
 */
function simulateLayout(
  nodes: KGNode[],
  edges: KGEdge[],
  width: number,
  height: number,
  iterations: number = 300
): GraphNodePosition[] {
  const nodeMap = new Map<string, number>();
  nodes.forEach((n, i) => nodeMap.set(n.id, i));

  const positions: GraphNodePosition[] = nodes.map((n) => ({
    id: n.id,
    x: width / 2 + (Math.random() - 0.5) * width * 0.6,
    y: height / 2 + (Math.random() - 0.5) * height * 0.6,
    vx: 0,
    vy: 0,
    label: n.label,
    category: n.category,
    radius: Math.max(6, Math.min(16, 6 + n.frequency * 2)),
    pinned: false,
  }));

  if (positions.length === 0) return positions;

  const k = Math.sqrt((width * height) / positions.length) * 0.8;

  for (let iter = 0; iter < iterations; iter++) {
    const temperature = (1 - iter / iterations) * 8;

    // Repulsive forces between all nodes
    for (let i = 0; i < positions.length; i++) {
      if (positions[i].pinned) continue;
      for (let j = i + 1; j < positions.length; j++) {
        if (positions[j].pinned) continue;
        let dx = positions[i].x - positions[j].x;
        let dy = positions[i].y - positions[j].y;
        let dist = Math.sqrt(dx * dx + dy * dy) || 1;
        let force = (k * k) / (dist * dist);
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

      const source = positions[sourceIdx];
      const target = positions[targetIdx];
      if (source.pinned && target.pinned) continue;

      let dx = target.x - source.x;
      let dy = target.y - source.y;
      let dist = Math.sqrt(dx * dx + dy * dy) || 1;
      let force = (dist * dist) / k;
      let fx = (dx / dist) * force;
      let fy = (dy / dist) * force;

      if (!source.pinned) {
        source.vx += fx;
        source.vy += fy;
      }
      if (!target.pinned) {
        target.vx -= fx;
        target.vy -= fy;
      }
    }

    // Gravity toward center
    for (const p of positions) {
      if (p.pinned) continue;
      let dx = width / 2 - p.x;
      let dy = height / 2 - p.y;
      p.vx += dx * 0.005;
      p.vy += dy * 0.005;
    }

    // Apply velocities with temperature cooling
    for (const p of positions) {
      if (p.pinned) continue;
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
 * Knowledge graph visualization panel with interactive force-directed graph.
 * 
 * Features:
 * - Force-directed layout with draggable nodes
 * - Pan and zoom support
 * - Node highlighting on hover/click
 * - Edge label display for selected nodes
 * - Category-based color coding
 */
export function KnowledgeGraphViz({ mapControllerRef }: KnowledgeGraphVizProps) {
  const { t } = useTranslation();
  const visible = useAppStore((s) => s.ui.knowledgegraphVizEnabled);
  const setVisible = useAppStore((s) => s.setKnowledgegraphVizEnabled);
  const knowledgegraph = useAppStore((s) => s.knowledgegraph);

  const [collapsed, setCollapsed] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);

  // Draggable panel position
  const EDGE_MARGIN = 12;
  const PANEL_WIDTH = 680;
  const [position, setPosition] = useState<{ right: number; bottom: number }>(() => ({
    right: EDGE_MARGIN,
    bottom: EDGE_MARGIN,
  }));
  const panelRef = useRef<HTMLDivElement>(null);

  // Canvas for graph visualization
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const graphPositionsRef = useRef<GraphNodePosition[]>([]);
  const viewTransformRef = useRef<ViewTransform>({ offsetX: 0, offsetY: 0, scale: 1 });
  const isPanningRef = useRef(false);
  const isDraggingNodeRef = useRef<string | null>(null);
  const lastMouseRef = useRef({ x: 0, y: 0 });
  const animFrameRef = useRef<number>(0);
  const needsRedrawRef = useRef(false);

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

  // Limit displayed nodes for performance (show top N by frequency)
  const MAX_DISPLAYED_NODES = 100;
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

  const connectedNodeIds = useMemo(() => {
    if (!selectedNodeId) return new Set<string>();
    const ids = new Set<string>();
    ids.add(selectedNodeId);
    for (const edge of connectedEdges) {
      ids.add(edge.sourceId);
      ids.add(edge.targetId);
    }
    return ids;
  }, [connectedEdges, selectedNodeId]);

  const selectedNode = selectedNodeId ? nodeMap.get(selectedNodeId) : null;

  // Convert screen coordinates to graph coordinates
  const screenToGraph = useCallback((screenX: number, screenY: number, canvasWidth: number, canvasHeight: number) => {
    const transform = viewTransformRef.current;
    return {
      x: (screenX - canvasWidth / 2) / transform.scale - transform.offsetX + canvasWidth / 2,
      y: (screenY - canvasHeight / 2) / transform.scale - transform.offsetY + canvasHeight / 2,
    };
  }, []);

  // Find node at position
  const findNodeAtPosition = useCallback((x: number, y: number, canvasWidth: number, canvasHeight: number) => {
    const graphPos = screenToGraph(x, y, canvasWidth, canvasHeight);
    for (let i = graphPositionsRef.current.length - 1; i >= 0; i--) {
      const pos = graphPositionsRef.current[i];
      const dx = graphPos.x - pos.x;
      const dy = graphPos.y - pos.y;
      if (dx * dx + dy * dy <= pos.radius * pos.radius) {
        return pos;
      }
    }
    return null;
  }, [screenToGraph]);

  // Draw the graph on canvas
  const drawGraph = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !knowledgegraph) return;
    
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;
    const positions = graphPositionsRef.current;
    const nodePosMap = new Map<string, GraphNodePosition>();
    positions.forEach(p => nodePosMap.set(p.id, p));
    const transform = viewTransformRef.current;

    // Save and apply transform
    ctx.save();
    ctx.clearRect(0, 0, width, height);
    
    // Apply view transform (scale + pan)
    ctx.translate(width / 2, height / 2);
    ctx.scale(transform.scale, transform.scale);
    ctx.translate(-width / 2 + transform.offsetX, -height / 2 + transform.offsetY);

    // Draw edges (only displayed edges)
    for (const edge of displayedEdges) {
      const source = nodePosMap.get(edge.sourceId);
      const target = nodePosMap.get(edge.targetId);
      if (!source || !target) continue;

      const isHighlighted = selectedNodeId && 
        (edge.sourceId === selectedNodeId || edge.targetId === selectedNodeId);
      const isHovered = hoveredNodeId && 
        (edge.sourceId === hoveredNodeId || edge.targetId === hoveredNodeId);
      const shouldHighlight = isHighlighted || isHovered;

      ctx.beginPath();
      ctx.moveTo(source.x, source.y);
      ctx.lineTo(target.x, target.y);
      
      if (shouldHighlight) {
        ctx.strokeStyle = 'rgba(99, 102, 241, 0.8)';
        ctx.lineWidth = 2.5 / transform.scale;
      } else {
        // Dim non-connected edges when something is selected/hovered
        const isDimmed = (selectedNodeId || hoveredNodeId) && !shouldHighlight;
        ctx.strokeStyle = isDimmed ? 'rgba(148, 163, 184, 0.1)' : 'rgba(148, 163, 184, 0.35)';
        ctx.lineWidth = 1 / transform.scale;
      }
      ctx.stroke();

      // Draw edge label if highlighted
      if (shouldHighlight && edge.label) {
        const midX = (source.x + target.x) / 2;
        const midY = (source.y + target.y) / 2;
        
        // Background for label
        ctx.font = `${Math.max(9, 11 / transform.scale)}px sans-serif`;
        const metrics = ctx.measureText(edge.label);
        const padding = 3 / transform.scale;
        ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
        ctx.fillRect(
          midX - metrics.width / 2 - padding,
          midY - 8 / transform.scale - padding,
          metrics.width + padding * 2,
          12 / transform.scale + padding * 2
        );
        
        ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(edge.label, midX, midY - 8 / transform.scale);
      }
    }

    // Draw nodes
    for (const pos of positions) {
      const node = nodeMap.get(pos.id);
      if (!node) continue;

      const isSelected = selectedNodeId === pos.id;
      const isHovered = hoveredNodeId === pos.id;
      const isConnected = connectedNodeIds.has(pos.id);
      const color = colors[pos.category] || '#888';

      // Dim non-connected nodes when something is selected/hovered
      const isDimmed = (selectedNodeId || hoveredNodeId) && !isConnected;
      const alpha = isDimmed ? 0.2 : 1;

      // Node glow for selected/hovered
      if (isSelected || isHovered) {
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, pos.radius + 6 / transform.scale, 0, Math.PI * 2);
        ctx.fillStyle = `${color}30`;
        ctx.fill();
      }

      // Node circle
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, pos.radius, 0, Math.PI * 2);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = isSelected || isHovered ? color : `${color}DD`;
      ctx.fill();
      
      if (isSelected || isHovered) {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2.5 / transform.scale;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // Node label
      const fontSize = Math.max(9, (isSelected || isHovered ? 12 : 10) / transform.scale);
      ctx.font = `${isSelected || isHovered ? 'bold ' : ''}${fontSize}px sans-serif`;
      ctx.fillStyle = isDimmed ? 'rgba(255, 255, 255, 0.2)' : (isSelected || isHovered ? '#fff' : 'rgba(255, 255, 255, 0.85)');
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(pos.label, pos.x, pos.y + pos.radius + 4 / transform.scale);
    }

    ctx.restore();
  }, [knowledgegraph, selectedNodeId, hoveredNodeId, nodeMap, colors, connectedNodeIds, displayedEdges]);

  // Schedule a redraw using requestAnimationFrame for smooth interactions
  const scheduleRedraw = useCallback(() => {
    if (needsRedrawRef.current) return;
    needsRedrawRef.current = true;
    animFrameRef.current = requestAnimationFrame(() => {
      needsRedrawRef.current = false;
      drawGraph();
    });
  }, [drawGraph]);

  // Simulate graph layout when data changes
  useEffect(() => {
    if (!knowledgegraph || !canvasRef.current || displayedNodes.length === 0) return;
    const canvas = canvasRef.current;
    const width = canvas.width;
    const height = canvas.height;
    
    // Use displayed nodes/edges for layout (limited for performance)
    graphPositionsRef.current = simulateLayout(
      displayedNodes,
      displayedEdges,
      width,
      height,
      100 // Reduced iterations for faster rendering
    );
    
    // Reset view transform
    viewTransformRef.current = { offsetX: 0, offsetY: 0, scale: 1 };
    
    drawGraph();
  }, [knowledgegraph, displayedNodes, displayedEdges, drawGraph]);

  // Canvas mouse event handlers
  const handleCanvasMouseDown = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const canvasX = x * scaleX;
    const canvasY = y * scaleY;

    lastMouseRef.current = { x: e.clientX, y: e.clientY };

    const node = findNodeAtPosition(canvasX, canvasY, canvas.width, canvas.height);
    
    if (node) {
      // Start dragging node
      isDraggingNodeRef.current = node.id;
    } else {
      // Start panning
      isPanningRef.current = true;
    }
  }, [findNodeAtPosition]);

  const handleCanvasMouseMove = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const canvasX = x * scaleX;
    const canvasY = y * scaleY;

    const dx = e.clientX - lastMouseRef.current.x;
    const dy = e.clientY - lastMouseRef.current.y;
    lastMouseRef.current = { x: e.clientX, y: e.clientY };

    if (isDraggingNodeRef.current) {
      // Drag node
      const node = graphPositionsRef.current.find(n => n.id === isDraggingNodeRef.current);
      if (node) {
        node.x += dx / viewTransformRef.current.scale;
        node.y += dy / viewTransformRef.current.scale;
        node.pinned = true;
        scheduleRedraw();
      }
    } else if (isPanningRef.current) {
      // Pan view
      viewTransformRef.current.offsetX += dx / viewTransformRef.current.scale;
      viewTransformRef.current.offsetY += dy / viewTransformRef.current.scale;
      scheduleRedraw();
    } else {
      // Hover detection
      const node = findNodeAtPosition(canvasX, canvasY, canvas.width, canvas.height);
      const newHovered = node?.id || null;
      if (newHovered !== hoveredNodeId) {
        setHoveredNodeId(newHovered);
        drawGraph();
        canvas.style.cursor = node ? 'pointer' : 'grab';
      }
    }
  }, [scheduleRedraw, findNodeAtPosition, hoveredNodeId]);

  const handleCanvasMouseUp = useCallback(() => {
    isDraggingNodeRef.current = null;
    isPanningRef.current = false;
    if (canvasRef.current) {
      canvasRef.current.style.cursor = 'grab';
    }
  }, []);

  const handleCanvasClick = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const canvasX = x * scaleX;
    const canvasY = y * scaleY;

    const node = findNodeAtPosition(canvasX, canvasY, canvas.width, canvas.height);
    if (node) {
      const kgNode = nodeMap.get(node.id);
      if (kgNode) {
        setSelectedNodeId(node.id);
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
    } else {
      setSelectedNodeId(null);
    }
    drawGraph();
  }, [findNodeAtPosition, nodeMap, mapControllerRef, drawGraph]);

  const handleCanvasWheel = useCallback((e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const canvasX = x * scaleX;
    const canvasY = y * scaleY;

    const transform = viewTransformRef.current;
    const zoomFactor = e.deltaY > 0 ? 0.9 : 1.1;
    const newScale = Math.max(0.1, Math.min(10, transform.scale * zoomFactor));
    
    // Zoom toward mouse position
    const graphBefore = screenToGraph(canvasX, canvasY, canvas.width, canvas.height);
    
    transform.scale = newScale;
    
    const graphAfter = screenToGraph(canvasX, canvasY, canvas.width, canvas.height);
    
    transform.offsetX += (graphAfter.x - graphBefore.x);
    transform.offsetY += (graphAfter.y - graphBefore.y);
    
    scheduleRedraw();
  }, [scheduleRedraw, screenToGraph]);

  // Zoom controls
  const handleZoomIn = useCallback(() => {
    const transform = viewTransformRef.current;
    transform.scale = Math.min(10, transform.scale * 1.2);
    drawGraph();
  }, [drawGraph]);

  const handleZoomOut = useCallback(() => {
    const transform = viewTransformRef.current;
    transform.scale = Math.max(0.1, transform.scale * 0.8);
    drawGraph();
  }, [drawGraph]);

  const handleResetView = useCallback(() => {
    viewTransformRef.current = { offsetX: 0, offsetY: 0, scale: 1 };
    // Unpin all nodes and re-simulate
    for (const pos of graphPositionsRef.current) {
      pos.pinned = false;
    }
    if (canvasRef.current && displayedNodes.length > 0) {
      graphPositionsRef.current = simulateLayout(
        displayedNodes,
        displayedEdges,
        canvasRef.current.width,
        canvasRef.current.height,
        100
      );
    }
    drawGraph();
  }, [drawGraph, displayedNodes, displayedEdges]);

  // Panel drag
  const handleDragStart = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button,input,canvas")) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startY = e.clientY;
    const origin = { right: position.right, bottom: position.bottom };

    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

    const handleMove = (move: PointerEvent) => {
      const card = handle.parentElement;
      const bounds = card?.parentElement?.getBoundingClientRect();
      const containerWidth = bounds?.width ?? window.innerWidth;
      const containerHeight = bounds?.height ?? window.innerHeight;
      const cardWidth = card?.getBoundingClientRect().width ?? PANEL_WIDTH;
      const cardHeight = card?.getBoundingClientRect().height ?? 80;
      const currentLeft = containerWidth - cardWidth - origin.right;
      const currentTop = containerHeight - cardHeight - origin.bottom;
      const clampedLeft = clamp(currentLeft + (move.clientX - startX), EDGE_MARGIN, containerWidth - cardWidth - EDGE_MARGIN);
      const clampedTop = clamp(currentTop + (move.clientY - startY), EDGE_MARGIN, containerHeight - cardHeight - EDGE_MARGIN);
      setPosition({
        right: containerWidth - cardWidth - clampedLeft,
        bottom: containerHeight - cardHeight - clampedTop,
      });
    };

    const handleUp = () => {
      handle.releasePointerCapture(e.pointerId);
      handle.removeEventListener("pointermove", handleMove);
      handle.removeEventListener("pointerup", handleUp);
      handle.removeEventListener("pointercancel", handleUp);
    };

    handle.addEventListener("pointermove", handleMove);
    handle.addEventListener("pointerup", handleUp);
    handle.addEventListener("pointercancel", handleUp);
  }, [position]);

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
      className="absolute z-[100] w-[680px] max-h-[90vh] rounded-lg border bg-background/95 backdrop-blur-md shadow-xl flex flex-col"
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
        <div className="flex items-center gap-2">
          <GripVertical className="h-3 w-3 text-muted-foreground" />
          <Network className="h-4 w-4" />
          <span className="text-xs font-semibold truncate max-w-[200px]">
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
          <div className="border-b shrink-0 relative">
            <canvas
              ref={canvasRef}
              width={640}
              height={420}
              className="w-full h-[420px] bg-muted/20 cursor-grab"
              style={{ touchAction: 'none' }}
              onMouseDown={handleCanvasMouseDown}
              onMouseMove={handleCanvasMouseMove}
              onMouseUp={handleCanvasMouseUp}
              onMouseLeave={handleCanvasMouseUp}
              onClick={handleCanvasClick}
              onWheel={handleCanvasWheel}
            />
            
            {/* Zoom controls */}
            <div className="absolute top-2 right-2 flex flex-col gap-1">
              <Button
                variant="secondary"
                size="sm"
                className="h-7 w-7 p-0 bg-background/80 backdrop-blur-sm"
                onClick={handleZoomIn}
                title="Zoom In"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="h-7 w-7 p-0 bg-background/80 backdrop-blur-sm"
                onClick={handleZoomOut}
                title="Zoom Out"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="h-7 w-7 p-0 bg-background/80 backdrop-blur-sm"
                onClick={handleResetView}
                title="Reset View"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </Button>
            </div>

            {/* Legend */}
            <div className="absolute top-2 left-2 bg-background/80 backdrop-blur-sm rounded-md p-2 text-[10px]">
              {Object.entries(nodesByCategory).map(([category]) => (
                <div key={category} className="flex items-center gap-1.5 mb-0.5 last:mb-0">
                  <span
                    className="inline-block w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: colors[category] || "#888" }}
                  />
                  <span className="text-muted-foreground">{category}</span>
                </div>
              ))}
            </div>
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

          {/* Body - Node details or list */}
          <ScrollArea className="flex-1 p-2 min-h-[150px] max-h-[250px]">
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
                    style={{ backgroundColor: colors[selectedNode.category] || "#888" }}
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
                          onClick={() => {
                            setSelectedNodeId(node.id);
                            drawGraph();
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
                          }}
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
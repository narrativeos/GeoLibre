import { useCallback, useEffect, useRef, useState } from "react";
import {
  useAppStore,
  type KGNode,
} from "@geolibre/core";
import type { MapController } from "@geolibre/map";
import maplibregl from "maplibre-gl";

/**
 * SVG overlay that draws curved lines between the knowledge graph panel
 * and map POI markers for selected nodes.
 *
 * Uses absolute positioning over the map container. Lines are updated
 * on every map move/zoom via requestAnimationFrame.
 */
interface KnowledgeGraphMapLinksProps {
  mapControllerRef: React.RefObject<MapController | null>;
  /** Callback to get the KG panel's DOM bounding rect */
  getPanelRect: () => DOMRect | null;
  /** Callback to get a node's center position within the panel */
  getNodePosition: (nodeId: string) => { x: number; y: number } | null;
}

interface LinkEndpoint {
  nodeId: string;
  panelX: number;
  panelY: number;
  mapX: number;
  mapY: number;
  color: string;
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

export function KnowledgeGraphMapLinks({
  mapControllerRef,
  getPanelRect,
  getNodePosition,
}: KnowledgeGraphMapLinksProps) {
  const kgMapLinkEnabled = useAppStore((s) => s.ui.kgMapLinkEnabled);
  const kgSelectedNodeId = useAppStore((s) => s.ui.kgSelectedNodeId);
  const kgSelectedPoiLayerId = useAppStore((s) => s.ui.kgSelectedPoiLayerId);
  const kgSelectedPoiFeatureId = useAppStore((s) => s.ui.kgSelectedPoiFeatureId);
  const knowledgegraph = useAppStore((s) => s.knowledgegraph);
  const layers = useAppStore((s) => s.layers);

  const [endpoints, setEndpoints] = useState<LinkEndpoint[]>([]);
  const [hoveredLink, setHoveredLink] = useState<string | null>(null);
  const rafRef = useRef<number>(0);

  // Build a node lookup
  const nodeMap = useRef<Map<string, KGNode>>(new Map());
  if (knowledgegraph) {
    for (const node of knowledgegraph.nodes) {
      nodeMap.current.set(node.id, node);
    }
  }

  // Compute map POI viewport coordinates from the selected POI
  const computeMapPOI = useCallback(
    (layerId: string | null, featureId: string | null) => {
      if (!layerId || !featureId) return null;
      const map = mapControllerRef.current?.getMap();
      if (!map) return null;

      const layer = layers.find((l) => l.id === layerId);
      if (!layer || !layer.geojson) return null;

      // Find the feature and get its center
      const feature = layer.geojson.features.find(
        (f) => String(f.id) === featureId
      );
      if (!feature) return null;

      const geom = feature.geometry;
      let lng: number, lat: number;
      if (geom.type === "Point") {
        lng = geom.coordinates[0];
        lat = geom.coordinates[1];
      } else if (geom.type === "MultiPoint" && (geom as any).coordinates?.length > 0) {
        lng = (geom as any).coordinates[0][0];
        lat = (geom as any).coordinates[0][1];
      } else {
        // For other geometries, use bounding box
        const bounds = feature?.bbox as [number, number, number, number] | undefined;
        if (bounds) {
          lng = (bounds[0] + bounds[2]) / 2;
          lat = (bounds[1] + bounds[3]) / 2;
        } else {
          // Fallback: try to extract from GeoJSON
          const json = JSON.stringify(geom);
          const nums = json.match(/-?\d+\.?\d*/g)?.map(Number).filter(n => !isNaN(n));
          if (nums && nums.length >= 2) {
            lng = nums[0];
            lat = nums[1];
          } else {
            return null;
          }
        }
      }

      // map.project() returns coords relative to the map container;
      // convert to viewport coords by adding the container's offset.
      const point = map.project([lng, lat]);
      const mapContainer = map.getCanvas()?.parentElement?.getBoundingClientRect();
      return {
        x: point.x + (mapContainer?.left ?? 0),
        y: point.y + (mapContainer?.top ?? 0),
      };
    },
    [mapControllerRef, layers]
  );

  // Update link endpoints on selection changes or map movement
  const updateEndpoints = useCallback(() => {
    if (!kgMapLinkEnabled) {
      setEndpoints([]);
      return;
    }

      const newEndpoints: LinkEndpoint[] = [];

    // 1. KG node → Map POI direction
    if (kgSelectedNodeId && knowledgegraph) {
      const node = nodeMap.current.get(kgSelectedNodeId);
      if (node?.geoRefs?.[0]?.location) {
        const panelRect = getPanelRect();
        if (panelRect) {
          const nodePos = getNodePosition(kgSelectedNodeId);
          if (nodePos) {
            const map = mapControllerRef.current?.getMap();
            if (map) {
              const mapPt = map.project([node.geoRefs[0].location.lng, node.geoRefs[0].location.lat]);
              // map.project() returns coords relative to the map container;
              // convert to viewport coords by adding the container's offset.
              const mapContainer = map.getCanvas()?.parentElement?.getBoundingClientRect();
              const mapViewportX = mapPt.x + (mapContainer?.left ?? 0);
              const mapViewportY = mapPt.y + (mapContainer?.top ?? 0);
              const panelAbsX = panelRect.left + window.scrollX;
              const panelAbsY = panelRect.top + window.scrollY;
              newEndpoints.push({
                nodeId: kgSelectedNodeId,
                panelX: panelAbsX + nodePos.x,
                panelY: panelAbsY + nodePos.y,
                mapX: mapViewportX,
                mapY: mapViewportY,
                color: CATEGORY_COLORS[node.category] || "#5470c6",
              });
            }
          }
        }
      }
    }

    // 2. Map POI → KG node direction
    if (kgSelectedPoiLayerId && kgSelectedPoiFeatureId && knowledgegraph) {
      // Find the KG node that corresponds to this POI
      const poi = computeMapPOI(kgSelectedPoiLayerId, kgSelectedPoiFeatureId);
      if (poi) {
        // Match POI to KG node by geoRefs
        let matchedNode: KGNode | null = null;
        for (const node of knowledgegraph.nodes) {
          if (node.geoRefs) {
            for (const geoRef of node.geoRefs) {
              if (geoRef.sourceBlockIds?.includes(kgSelectedPoiFeatureId)) {
                matchedNode = node;
                break;
              }
              // Also try matching by OSM id if available
              if (geoRef.osm && geoRef.osm.osmId) {
                const layer = layers.find((l) => l.id === kgSelectedPoiLayerId);
                const feature = layer?.geojson?.features.find(
                  (f) => String(f.id) === kgSelectedPoiFeatureId
                );
                const osmId = feature?.properties?.osm_id;
                const osmType = feature?.properties?.osm_type;
                if (osmId === String(geoRef.osm.osmId) && osmType === geoRef.osm.osmType) {
                  matchedNode = node;
                  break;
                }
              }
            }
          }
          if (matchedNode) break;
        }

        if (matchedNode) {
          const panelRect = getPanelRect();
          if (panelRect) {
            const nodePos = getNodePosition(matchedNode.id);
            if (nodePos) {
              const panelAbsX = panelRect.left + window.scrollX;
              const panelAbsY = panelRect.top + window.scrollY;
              // SVG is now fixed at (0,0) of the viewport
              newEndpoints.push({
                nodeId: matchedNode.id,
                panelX: panelAbsX + nodePos.x,
                panelY: panelAbsY + nodePos.y,
                mapX: poi.x,
                mapY: poi.y,
                color: CATEGORY_COLORS[matchedNode.category] || "#5470c6",
              });
            }
          }
        }
      }
    }

    setEndpoints(newEndpoints);
  }, [
    kgMapLinkEnabled,
    kgSelectedNodeId,
    kgSelectedPoiLayerId,
    kgSelectedPoiFeatureId,
    knowledgegraph,
    mapControllerRef,
    getPanelRect,
    getNodePosition,
    computeMapPOI,
    layers,
  ]);

  // Watch for changes and update
  useEffect(() => {
    updateEndpoints();
  }, [updateEndpoints]);

  // Listen to map move/zoom events for dynamic updates
  useEffect(() => {
    if (!kgMapLinkEnabled) return;
    const map = mapControllerRef.current?.getMap();
    if (!map) return;

    const handler = () => {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(updateEndpoints);
    };

    map.on("move", handler);
    map.on("zoom", handler);

    // Also update on window resize
    window.addEventListener("resize", handler);

    return () => {
      cancelAnimationFrame(rafRef.current);
      map.off("move", handler);
      map.off("zoom", handler);
      window.removeEventListener("resize", handler);
    };
  }, [kgMapLinkEnabled, mapControllerRef, updateEndpoints]);

  if (!kgMapLinkEnabled || endpoints.length === 0) {
    return null;
  }

  // Generate a cubic bezier path between two points
  const bezierPath = (x1: number, y1: number, x2: number, y2: number) => {
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    // Add curvature based on distance
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dist = Math.sqrt(dx * dx + dy * dy);
    const curvature = Math.min(dist * 0.3, 100);
    // Perpendicular offset for control points
    const nx = -dy / dist * curvature * 0.3;
    const ny = dx / dist * curvature * 0.3;
    return `M ${x1} ${y1} C ${mx + nx} ${my + ny}, ${mx - nx} ${my - ny}, ${x2} ${y2}`;
  };

  return (
    <svg
      id="kg-map-links-svg"
      className="fixed inset-0 w-screen h-screen pointer-events-none z-[99]"
      style={{ overflow: "visible" }}
    >
      <defs>
        <filter id="kg-link-glow">
          <feGaussianBlur stdDeviation="2" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      {endpoints.map((ep, i) => {
        const isHovered = hoveredLink === ep.nodeId;
        const path = bezierPath(ep.panelX, ep.panelY, ep.mapX, ep.mapY);
        return (
          <g key={ep.nodeId} className="pointer-events-auto">
            {/* Invisible wider hit area */}
            <path
              d={path}
              fill="none"
              stroke="transparent"
              strokeWidth={16}
              onMouseEnter={() => setHoveredLink(ep.nodeId)}
              onMouseLeave={() => setHoveredLink(null)}
            />
            {/* Visible line */}
            <path
              d={path}
              fill="none"
              stroke={ep.color}
              strokeWidth={isHovered ? 3 : 1.5}
              strokeDasharray={isHovered ? "none" : "6 3"}
              opacity={isHovered ? 0.9 : 0.5}
              filter={isHovered ? "url(#kg-link-glow)" : undefined}
              style={{ transition: "all 0.2s ease" }}
            />
            {/* Panel endpoint dot */}
            <circle
              cx={ep.panelX}
              cy={ep.panelY}
              r={isHovered ? 5 : 3}
              fill={ep.color}
              opacity={isHovered ? 1 : 0.7}
            />
            {/* Map endpoint dot */}
            <circle
              cx={ep.mapX}
              cy={ep.mapY}
              r={isHovered ? 6 : 4}
              fill={ep.color}
              opacity={isHovered ? 1 : 0.8}
            />
          </g>
        );
      })}
    </svg>
  );
}
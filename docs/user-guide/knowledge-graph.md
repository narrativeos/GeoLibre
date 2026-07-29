# Knowledge Graph

A knowledge graph overlays NLP-derived entities and their relations onto the map.
Each node represents a named entity extracted from narrative text (places,
organizations, persons, concepts, etc.), and each edge represents a semantic or
syntactic relation between two nodes. Nodes that have geographic coordinates are
linked to POI markers on the map, creating a bidirectional connection between the
graph and the geographic layer.

The knowledge graph is imported as a standalone JSON file (or embedded in a
`.geolibre.json` project file) and visualized as a floating overlay on the map.

## JSON Structure

The knowledge graph is a JSON object with these top-level fields:

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `title` | `string` | Yes | Graph title shown in the panel header |
| `description` | `string` | Yes | Brief description of the graph content |
| `source` | `string` | Yes | NLP pipeline identifier (e.g. `"hanlp_v2"`) |
| `timestamp` | `string` | Yes | ISO-8601 build timestamp |
| `nodes` | `KGNode[]` | Yes | Array of entity nodes |
| `edges` | `KGEdge[]` | Yes | Array of relation edges |
| `visualization` | `KGVisualization` | No | Optional visualization configuration |

### Nodes

Each node represents a deduplicated named entity. Multiple mentions of the same
entity across text blocks are merged into one node with a `mentions` array.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | `string` | Yes | Globally unique id (e.g. `"node_LOCATION_北京"`) |
| `label` | `string` | Yes | Display label |
| `normalized` | `string` | Yes | Normalized name for matching |
| `category` | `KGNodeCategory` | Yes | Entity category (see enumerations below) |
| `frequency` | `number` | Yes | Number of distinct blocks this entity appears in |
| `geoRefs` | `KGGeoRef[]` | No | Geographic references linking to POI features |
| `mentions` | `KGMention[]` | Yes | Every mention of this entity across text blocks |

### Edges

Each edge represents a directed relation between two nodes, derived from semantic
role labeling (SRL) or dependency parsing.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | `string` | Yes | Globally unique id (e.g. `"edge_sem_001"`) |
| `sourceId` | `string` | Yes | Source node id |
| `targetId` | `string` | Yes | Target node id |
| `type` | `KGEdgeType` | Yes | Relation type (see enumerations below) |
| `label` | `string` | Yes | Human-readable label (e.g. `"nsubj（主语）"`) |
| `predicateVerb` | `string` | No | Predicate verb for semantic edges |
| `confidence` | `number` | Yes | Confidence score (0–1) |
| `provenance` | `KGProvenance` | Yes | Source trace back to the original text |

### Geographic References (KGGeoRef)

A `KGGeoRef` bridges a knowledge graph node to POI features in a companion
`locations.geolibre.json` file. GeoLibre uses these references to draw visual
links between graph nodes and map markers.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `sourceBlockIds` | `string[]` | Yes | Text-block UUIDs matching `feature.properties.source_block_ids` in the locations layer |
| `location` | `{ lng, lat }` | No | Resolved map coordinates |
| `osm` | `OSMRef` | No | OSM identifiers for precise POI matching |

The `osm` sub-object:

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `osmType` | `"node" \| "way" \| "relation"` | Yes | OSM element type |
| `osmId` | `number` | Yes | OSM numeric id |
| `placeId` | `string` | Yes | Nominatim place id |
| `displayName` | `string` | Yes | Full display name |
| `className` | `string` | Yes | Feature class (e.g. `"building"`) |
| `featureType` | `string` | Yes | Feature type (e.g. `"train_station"`) |

### Mentions (KGMention)

Each mention records one occurrence of an entity inside a single text block.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `blockId` | `string` | Yes | Text-block UUID |
| `span` | `[number, number]` | Yes | Character position `[start, end]` in the block content |
| `confidence` | `number` | Yes | NER confidence score |
| `syntacticRole` | `string` | No | Syntactic role (`"Subject"`, `"Object"`, `"Adverbial"`) |
| `governingVerb` | `string` | No | Governing verb of the clause |

### Provenance (KGProvenance)

Provenance traces an edge back to the source text for verification.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `blockId` | `string` | Yes | Text-block UUID |
| `evidence` | `string` | Yes | Evidence text snippet |
| `source` | `string` | Yes | Source identifier (e.g. `"srl/玩"`, `"dep/nsubj"`, `"ner/pku"`) |
| `confidence` | `number` | Yes | Confidence score (0–1) |

### Visualization Configuration (KGVisualization)

Optional settings that control how the graph is rendered in GeoLibre.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `layout` | `string` | No | Layout algorithm: `"force"`, `"hierarchical"`, `"geo"`, `"circular"` (default: `"force"`) |
| `showGeoNodes` | `boolean` | No | Show geolocated nodes on the basemap at real coordinates (default: `true`) |
| `nodeColors` | `Record<string, string>` | No | Per-category node fill colors (hex strings) |
| `edgeWidthByConfidence` | `boolean` | No | Scale edge stroke-width by confidence (default: `true`) |
| `poiHighlight` | `object` | No | Highlight config: `{ highlightNodes, highlightEdges, highlightBlocks }` (all booleans) |

## Enumerations

### KGNodeCategory

| Value | Description | Example |
|-------|-------------|---------|
| `"LOCATION"` | Geographic place (linked to OSM POI) | `"北京"`, `"南京南站"` |
| `"ORGANIZATION"` | Organization or institution | `"中国国家铁路集团有限公司"` |
| `"PERSON"` | Person name | `"鲁迅"` |
| `"TIME"` | Temporal expression | `"2024年"` |
| `"EVENT"` | Event or activity | `"畅游"` |
| `"CONCEPT"` | Abstract concept | `"黏土"` |
| `"ARTIFACT"` | Physical artifact or cultural object | `"彩陶瓶"` |

### KGEdgeType

| Value | Description | Source |
|-------|-------------|--------|
| `"SEMANTIC"` | General semantic relation (RELATES_TO) | SRL |
| `"AGENT"` | Agent / subject (nsubj) | SRL + Dependency |
| `"PATIENT"` | Patient / object (dobj) | SRL + Dependency |
| `"LOCATION_AT"` | Location relation | SRL |
| `"TIME_AT"` | Time relation | SRL |
| `"MODIFIER"` | Modifier relation (amod, nn, rcmod, assmod) | Dependency |
| `"COORDINATION"` | Coordination / conjunction (conj) | Dependency |

## Bidirectional POI Links

The knowledge graph links to map POIs through two matching strategies:

### Block ID Matching

Each `KGNode.geoRefs[].sourceBlockIds` contains text-block UUIDs. GeoLibre
matches these against `feature.properties.source_block_ids` in the locations
layer to find the corresponding POI feature(s).

**KG Node → Map POI**: Read `geoRefs[].sourceBlockIds`, find POI features with
matching `source_block_ids`, draw connection lines.

**Map POI → KG Node**: On POI click, read `feature.properties.source_block_ids`,
find KG nodes whose `mentions[].blockId` matches any of those ids, highlight
those nodes and their connected edges in the graph overlay.

### OSM Precise Matching (Optional Optimization)

When `KGNode.geoRefs[].osm` is present, GeoLibre can directly match the POI
feature using `osm.osmId` + `osm.osmType` against `feature.properties.osm_id` +
`feature.properties.osm_type`, avoiding the block ID iteration for fast
positioning.

## Complete Example

```json
{
  "title": "中国铁道文学知识图谱",
  "description": "基于叙事文本的实体、句法依存与语义关系知识图谱",
  "source": "hanlp_v2",
  "timestamp": "2026-07-17T14:39:53Z",
  "nodes": [
    {
      "id": "node_LOCATION_南京南站",
      "label": "南京南站",
      "normalized": "南京南站",
      "category": "LOCATION",
      "frequency": 1,
      "geoRefs": [
        {
          "sourceBlockIds": ["966ef4c1-77ca-4f45-bdc7-007e6a9eff50"],
          "location": { "lng": 118.7929729, "lat": 31.9706678 },
          "osm": {
            "osmType": "way",
            "osmId": 121887178,
            "placeId": "4926947",
            "displayName": "南京南站, 六朝路, 雨花街道, 雨花台区, 南京市, 江苏省, 210022, 中国",
            "className": "building",
            "featureType": "train_station"
          }
        }
      ],
      "mentions": [
        {
          "blockId": "966ef4c1-77ca-4f45-bdc7-007e6a9eff50",
          "span": [95, 99],
          "confidence": 1.0,
          "syntacticRole": "Adverbial",
          "governingVerb": "办理"
        }
      ]
    },
    {
      "id": "node_ORGANIZATION_中国国家铁路集团有限公司",
      "label": "中国国家铁路集团有限公司",
      "normalized": "中国国家铁路集团有限公司",
      "category": "ORGANIZATION",
      "frequency": 1,
      "mentions": [
        {
          "blockId": "14b9999e-2281-42c9-8a7b-51651f8a8478",
          "span": [3, 15],
          "confidence": 0.9999,
          "syntacticRole": "Subject",
          "governingVerb": "主办"
        }
      ]
    },
    {
      "id": "node_LOCATION_北京",
      "label": "北京",
      "normalized": "北京",
      "category": "LOCATION",
      "frequency": 3,
      "geoRefs": [
        {
          "sourceBlockIds": ["b7cc18f8-xxxx"],
          "location": { "lng": 116.4074, "lat": 39.9042 },
          "osm": {
            "osmType": "relation",
            "osmId": 912940,
            "placeId": "244082",
            "displayName": "北京市, 中国",
            "className": "place",
            "featureType": "city"
          }
        }
      ],
      "mentions": [
        {
          "blockId": "b7cc18f8-xxxx",
          "span": [3, 5],
          "confidence": 0.9999,
          "syntacticRole": "Object",
          "governingVerb": "畅游"
        }
      ]
    },
    {
      "id": "node_EVENT_畅游",
      "label": "畅游",
      "normalized": "畅游",
      "category": "EVENT",
      "frequency": 1,
      "mentions": [
        {
          "blockId": "b7cc18f8-xxxx",
          "span": [0, 2],
          "confidence": 0.9915
        }
      ]
    }
  ],
  "edges": [
    {
      "id": "edge_sem_001",
      "sourceId": "node_EVENT_畅游",
      "targetId": "node_LOCATION_北京",
      "type": "PATIENT",
      "label": "畅游 → 北京",
      "predicateVerb": "畅游",
      "confidence": 0.85,
      "provenance": {
        "blockId": "b7cc18f8-xxxx",
        "evidence": "畅游北京",
        "source": "srl/畅游",
        "confidence": 0.85
      }
    },
    {
      "id": "edge_dep_001",
      "sourceId": "node_ORGANIZATION_中国国家铁路集团有限公司",
      "targetId": "node_EVENT_畅游",
      "type": "AGENT",
      "label": "nsubj（主语）",
      "confidence": 0.99,
      "provenance": {
        "blockId": "14b9999e-2281-42c9-8a7b-51651f8a8478",
        "evidence": "中国国家铁路集团有限公司主办",
        "source": "dep/nsubj",
        "confidence": 0.99
      }
    }
  ],
  "visualization": {
    "layout": "force",
    "showGeoNodes": true,
    "nodeColors": {
      "LOCATION": "#4CAF50",
      "ORGANIZATION": "#2196F3",
      "PERSON": "#FF9800",
      "EVENT": "#9C27B0",
      "CONCEPT": "#607D8B",
      "ARTIFACT": "#795548",
      "TIME": "#00BCD4"
    },
    "edgeWidthByConfidence": true,
    "poiHighlight": {
      "highlightNodes": true,
      "highlightEdges": true,
      "highlightBlocks": false
    }
  }
}
```

## Import

To load a knowledge graph into GeoLibre:

1. **Save the JSON** file (e.g. `knowledge-graph.json`) produced by your NLP
   pipeline in the canonical format above.
2. **Open** **Project → Knowledge Graph** to open the knowledge graph panel.
3. **Import** the JSON file. GeoLibre validates the structure, builds the node
   and edge lists, and links geolocated nodes to POI markers in the project's
   locations layer.
4. The graph overlay appears as a floating panel on the map. Click any node to
   see its mentions and fly to its location on the map. Click any map POI to
   highlight its connected nodes in the graph.

!!! note "External Pipeline"
    The knowledge graph JSON is typically produced by an external tool that
    converts NLP output (e.g. HanLP `semantic_result.json`) into this canonical
    format. The pipeline is responsible for entity deduplication, geocoding
    (populating `geoRefs`), and relation extraction. GeoLibre only reads the
    final JSON and renders it.
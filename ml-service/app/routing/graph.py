"""
Routing graph — nodes, edges, and the haversine distance function.

Design (per CLAUDE.md DSA table):
  Algorithm: A* with haversine heuristic
  Heuristic: admissible (never overestimates) + consistent (satisfies triangle
             inequality) → guarantees optimal path and correct termination.
             Haversine is admissible because it computes great-circle distance,
             which is always ≤ any actual road path through the graph.

Usage:
    g = Graph()
    g.add_node("Chennai",  lat=13.0827, lon=80.2707)
    g.add_node("Tambaram", lat=12.9249, lon=80.1000)
    g.add_edge("Chennai", "Tambaram", distance_km=23.5)
    path = astar.find_route(g, "Chennai", "Tambaram")
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field


# ── Haversine ─────────────────────────────────────────────────────────────────

_EARTH_RADIUS_KM = 6_371.0


def haversine(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """
    Great-circle distance in km between two (lat, lon) coordinates.

    This is the heuristic h(n) for A*:
      - Admissible: great-circle ≤ any road path (roads curve ≥ as-the-crow-flies).
      - Consistent: |h(n) − h(n')| ≤ cost(n, n') for all edges n→n'.
    """
    rlat1, rlon1 = math.radians(lat1), math.radians(lon1)
    rlat2, rlon2 = math.radians(lat2), math.radians(lon2)
    dlat = rlat2 - rlat1
    dlon = rlon2 - rlon1
    a = math.sin(dlat / 2) ** 2 + math.cos(rlat1) * math.cos(rlat2) * math.sin(dlon / 2) ** 2
    return _EARTH_RADIUS_KM * 2 * math.asin(math.sqrt(min(a, 1.0)))


# ── Graph primitives ──────────────────────────────────────────────────────────

@dataclass
class Node:
    node_id:  str
    lat:      float
    lon:      float
    label:    str = ""   # human-readable name (e.g. "Chennai Central")


@dataclass
class Edge:
    to:          str     # destination node_id
    distance_km: float   # road distance (≥ haversine of endpoints)


@dataclass
class Graph:
    """Undirected weighted graph; edges stored as adjacency lists."""

    nodes: dict[str, Node]               = field(default_factory=dict)
    adj:   dict[str, list[Edge]]         = field(default_factory=dict)

    def add_node(self, node_id: str, lat: float, lon: float, label: str = "") -> None:
        self.nodes[node_id] = Node(node_id, lat, lon, label or node_id)
        if node_id not in self.adj:
            self.adj[node_id] = []

    def add_edge(
        self,
        from_id: str,
        to_id:   str,
        distance_km: float | None = None,
    ) -> None:
        """
        Add an undirected edge.  If distance_km is None, uses haversine of
        the two endpoints.

        Admissibility invariant: the stored edge distance is always
        max(given, haversine).  An edge shorter than the great-circle
        distance between its endpoints would violate the A* admissibility
        requirement and could cause suboptimal routes.
        """
        from_n = self.nodes[from_id]
        to_n   = self.nodes[to_id]
        h = haversine(from_n.lat, from_n.lon, to_n.lat, to_n.lon)
        # Clamp to haversine so the heuristic is always admissible
        dist = max(distance_km if distance_km is not None else h, h)
        self.adj[from_id].append(Edge(to_id,   dist))
        self.adj[to_id  ].append(Edge(from_id, dist))

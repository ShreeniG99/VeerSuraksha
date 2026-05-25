"""
A* pathfinding on the routing graph.

Algorithm:
  Standard A* using a binary-heap open set.
  f(n) = g(n) + h(n)
    g(n) = actual road distance from start to n
    h(n) = haversine(n, goal)  — admissible + consistent

Time:  O((V + E) log V) with a binary heap (same as Dijkstra)
Space: O(V)  — g_score dict + came_from dict + heap

Compared to Dijkstra: identical worst-case, but goal-biased exploration means
typically far fewer nodes are expanded on geographically coherent graphs.

Returns:
  RouteResult with waypoints (node_ids + coords) and total distance, or
  None if no path exists between start_id and goal_id.
"""

from __future__ import annotations

import heapq
from dataclasses import dataclass

from .graph import Graph, haversine


@dataclass
class Waypoint:
    node_id: str
    lat:     float
    lon:     float
    label:   str


@dataclass
class RouteResult:
    waypoints:        list[Waypoint]
    total_distance_km: float
    nodes_expanded:   int   # diagnostic: how many nodes A* popped from the heap


def find_route(graph: Graph, start_id: str, goal_id: str) -> RouteResult | None:
    """
    Run A* from *start_id* to *goal_id* on *graph*.

    Args:
        graph:    Routing graph with nodes and adjacency lists.
        start_id: Source node ID.
        goal_id:  Destination node ID.

    Returns:
        RouteResult if a path exists, None otherwise.

    Raises:
        KeyError: If start_id or goal_id are not in graph.nodes.
    """
    start_node = graph.nodes[start_id]
    goal_node  = graph.nodes[goal_id]

    if start_id == goal_id:
        wp = Waypoint(
            node_id=start_id,
            lat=start_node.lat, lon=start_node.lon,
            label=start_node.label,
        )
        return RouteResult(waypoints=[wp], total_distance_km=0.0, nodes_expanded=0)

    # ── A* state ────────────────────────────────────────────────────────────
    # heap: (f_score, node_id) — tie-break on node_id for determinism
    h_start = haversine(start_node.lat, start_node.lon, goal_node.lat, goal_node.lon)
    heap: list[tuple[float, str]] = [(h_start, start_id)]

    g_score:   dict[str, float] = {start_id: 0.0}
    came_from: dict[str, str]   = {}
    closed:    set[str]         = set()
    nodes_expanded = 0

    while heap:
        f, current_id = heapq.heappop(heap)

        if current_id in closed:
            continue

        nodes_expanded += 1
        closed.add(current_id)

        if current_id == goal_id:
            return _reconstruct(graph, came_from, start_id, goal_id, g_score[goal_id], nodes_expanded)

        current_g = g_score[current_id]
        current_node = graph.nodes[current_id]

        for edge in graph.adj.get(current_id, []):
            neighbour_id = edge.to
            if neighbour_id in closed:
                continue

            tentative_g = current_g + edge.distance_km
            if tentative_g < g_score.get(neighbour_id, float("inf")):
                g_score[neighbour_id]   = tentative_g
                came_from[neighbour_id] = current_id
                neighbour_node = graph.nodes[neighbour_id]
                h = haversine(
                    neighbour_node.lat, neighbour_node.lon,
                    goal_node.lat,      goal_node.lon,
                )
                heapq.heappush(heap, (tentative_g + h, neighbour_id))

    return None   # no path found


def _reconstruct(
    graph:        Graph,
    came_from:    dict[str, str],
    start_id:     str,
    goal_id:      str,
    total_dist:   float,
    nodes_expanded: int,
) -> RouteResult:
    """Trace back from goal to start via came_from, then reverse."""
    path: list[str] = []
    cur = goal_id
    while cur != start_id:
        path.append(cur)
        cur = came_from[cur]
    path.append(start_id)
    path.reverse()

    waypoints = [
        Waypoint(
            node_id=nid,
            lat=graph.nodes[nid].lat,
            lon=graph.nodes[nid].lon,
            label=graph.nodes[nid].label,
        )
        for nid in path
    ]
    return RouteResult(
        waypoints=waypoints,
        total_distance_km=round(total_dist, 3),
        nodes_expanded=nodes_expanded,
    )

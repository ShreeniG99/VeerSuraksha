"""
T21 — A* routing tests.

Tests:
  1. Haversine is admissible on a known pair of coordinates.
  2. A* finds the trivial path (same start + goal).
  3. A* finds the correct 2-hop path on a 4-node diamond graph.
  4. A* finds the optimal path (not just any path) on a weighted graph.
  5. A* returns None when no path exists (disconnected graph).
  6. A* expands fewer nodes than Dijkstra (goal-bias benefit).
  7. Stub map loads; key nodes are present.
  8. /v1/route endpoint returns 200 with valid waypoints.
  9. /v1/route returns 404 for unknown node.
"""

from __future__ import annotations

import math

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.routing.astar import find_route
from app.routing.graph import Graph, haversine
from app.routing.stub_map import build_stub_map

client = TestClient(app)


# ── Haversine ─────────────────────────────────────────────────────────────────


def test_haversine_known_pair() -> None:
    """
    Chennai Central → Tambaram: ~23 km air.
    Any reasonable road distance should be > haversine (admissibility).
    """
    dist = haversine(13.0827, 80.2707, 12.9249, 80.1000)
    assert 20 < dist < 26, f"Expected ~23 km, got {dist:.2f}"


def test_haversine_zero_for_same_point() -> None:
    h = haversine(13.0, 80.0, 13.0, 80.0)
    assert h == pytest.approx(0.0, abs=1e-6)


def test_haversine_symmetric() -> None:
    d1 = haversine(13.0, 80.0, 12.5, 79.5)
    d2 = haversine(12.5, 79.5, 13.0, 80.0)
    assert d1 == pytest.approx(d2, abs=1e-9)


# ── A* on simple graphs ───────────────────────────────────────────────────────


def _simple_grid() -> Graph:
    """
    5-node graph (nodes spaced ~1 km apart so explicit edge weights dominate):

        A ─(20)─ B ─(20)─ C
        │                 │
       (6)               (6)
        │                 │
        D ────(5)──────── E

    Optimal A→C: A→D(6)→E(5)→C(6) = 17
    vs A→B(20)→C(20) = 40

    Nodes are 0.01° apart (≈1.1 km haversine), so edge distances of 5–6 km
    are well above haversine and are stored as-is (no admissibility clamping).
    """
    g = Graph()
    # Place nodes ~1.1 km apart (0.01° spacing)
    g.add_node("A", lat=13.00, lon=80.00)
    g.add_node("B", lat=13.00, lon=80.01)   # ~1.1 km east of A
    g.add_node("C", lat=13.00, lon=80.02)   # ~1.1 km east of B
    g.add_node("D", lat=12.99, lon=80.00)   # ~1.1 km south of A
    g.add_node("E", lat=12.99, lon=80.02)   # ~1.1 km south of C
    g.add_edge("A", "B", 20)
    g.add_edge("B", "C", 20)
    g.add_edge("A", "D",  6)
    g.add_edge("D", "E",  5)
    g.add_edge("E", "C",  6)
    return g


def test_astar_trivial_same_start_goal() -> None:
    g = _simple_grid()
    result = find_route(g, "A", "A")
    assert result is not None
    assert len(result.waypoints) == 1
    assert result.waypoints[0].node_id == "A"
    assert result.total_distance_km == pytest.approx(0.0)
    assert result.nodes_expanded == 0


def test_astar_finds_optimal_path() -> None:
    """A* should find A→D→E→C (cost=17) not A→B→C (cost=40)."""
    g = _simple_grid()
    result = find_route(g, "A", "C")
    assert result is not None
    node_ids = [w.node_id for w in result.waypoints]
    assert node_ids == ["A", "D", "E", "C"]
    assert result.total_distance_km == pytest.approx(17.0)


def test_astar_direct_edge() -> None:
    """Single-edge path."""
    g = _simple_grid()
    result = find_route(g, "A", "D")
    assert result is not None
    assert [w.node_id for w in result.waypoints] == ["A", "D"]
    assert result.total_distance_km == pytest.approx(6.0)


def test_astar_no_path_disconnected() -> None:
    """Disconnected graph → None."""
    g = Graph()
    g.add_node("X", lat=13.0, lon=80.0)
    g.add_node("Y", lat=14.0, lon=81.0)
    # No edges
    result = find_route(g, "X", "Y")
    assert result is None


def test_astar_returns_waypoint_coords() -> None:
    """Waypoints contain lat/lon from graph nodes."""
    g = _simple_grid()
    result = find_route(g, "A", "D")
    assert result is not None
    a_wp = result.waypoints[0]
    assert a_wp.lat == pytest.approx(13.00)
    assert a_wp.lon == pytest.approx(80.00)
    d_wp = result.waypoints[1]
    assert d_wp.lat == pytest.approx(12.99)


def test_astar_expands_fewer_nodes_than_exhaustive() -> None:
    """
    A* with a good heuristic expands fewer nodes than exploring all reachable
    nodes.  On a 5-node graph, optimal A*→C should need ≤ 4 expansions.
    (Dijkstra without heuristic would typically expand all 5 nodes.)
    """
    g = _simple_grid()
    result = find_route(g, "A", "C")
    assert result is not None
    assert result.nodes_expanded <= 4, (
        f"A* expanded {result.nodes_expanded} nodes; expected ≤ 4"
    )


# ── Stub map ──────────────────────────────────────────────────────────────────


def test_stub_map_loads() -> None:
    """Stub map builds without error and contains key nodes."""
    g = build_stub_map()
    for nid in ("CHN_CTR", "TAMBARAM", "ADYAR", "ANNA_NGR"):
        assert nid in g.nodes, f"Expected node {nid!r} in stub map"


def test_stub_map_edges_are_admissible() -> None:
    """
    Every road edge must be ≥ haversine of its endpoints (admissibility gate).
    If any edge is shorter than the great-circle distance, the heuristic
    becomes inadmissible and A* may return a suboptimal path.
    """
    g = build_stub_map()
    violations: list[str] = []
    for from_id, edges in g.adj.items():
        from_n = g.nodes[from_id]
        for edge in edges:
            to_n = g.nodes[edge.to]
            h = haversine(from_n.lat, from_n.lon, to_n.lat, to_n.lon)
            if edge.distance_km < h - 0.5:   # 0.5 km tolerance for rounding
                violations.append(
                    f"{from_id}→{edge.to}: road={edge.distance_km:.1f} < haversine={h:.1f}"
                )
    assert not violations, "Inadmissible edges found:\n" + "\n".join(violations)


def test_stub_map_route_chn_to_tambaram() -> None:
    """Should find a route from Chennai Central to Tambaram."""
    g = build_stub_map()
    result = find_route(g, "CHN_CTR", "TAMBARAM")
    assert result is not None
    assert result.waypoints[0].node_id == "CHN_CTR"
    assert result.waypoints[-1].node_id == "TAMBARAM"
    assert result.total_distance_km > 0
    # Sanity: each individual edge ≥ haversine (enforced by Graph.add_edge),
    # so the total route ≥ haversine of each hop.
    # We just verify the route is plausible (> 15 km, < 100 km for this pair).
    assert 15 < result.total_distance_km < 100


# ── /v1/route endpoint ────────────────────────────────────────────────────────


def test_route_endpoint_valid() -> None:
    """POST /v1/route with valid nodes returns 200 and waypoints."""
    resp = client.post("/v1/route", json={"start_node": "CHN_CTR", "goal_node": "ADYAR"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["start_node"] == "CHN_CTR"
    assert body["goal_node"]  == "ADYAR"
    assert len(body["waypoints"]) >= 2
    assert body["total_distance_km"] > 0
    assert body["nodes_expanded"] >= 1


def test_route_endpoint_same_start_goal() -> None:
    """Start == goal → single-waypoint route, distance=0."""
    resp = client.post("/v1/route", json={"start_node": "CHN_CTR", "goal_node": "CHN_CTR"})
    assert resp.status_code == 200
    body = resp.json()
    assert len(body["waypoints"]) == 1
    assert body["total_distance_km"] == pytest.approx(0.0)


def test_route_endpoint_unknown_node() -> None:
    """Unknown node → 404."""
    resp = client.post("/v1/route", json={"start_node": "CHN_CTR", "goal_node": "NONEXIST"})
    assert resp.status_code == 404


def test_route_endpoint_waypoint_shape() -> None:
    """Each waypoint has node_id, lat, lon, label keys."""
    resp = client.post("/v1/route", json={"start_node": "CHN_CTR", "goal_node": "TAMBARAM"})
    assert resp.status_code == 200
    for wp in resp.json()["waypoints"]:
        assert "node_id" in wp
        assert "lat" in wp
        assert "lon" in wp
        assert "label" in wp
        assert isinstance(wp["lat"], float)
        assert isinstance(wp["lon"], float)

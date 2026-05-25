"""
Stub routing graph — key crisis-response locations in the Chennai metropolitan area.

In production this would be loaded from an OSM (OpenStreetMap) extract using
e.g. osmnx or a pre-processed graph file.  The stub provides enough nodes to
demonstrate offline A* routing without any external data.

Node IDs are short alphanumeric strings; labels are human-readable place names.
Road distances are approximate and slightly > haversine (road detours ≈ 1.2× air).
"""

from __future__ import annotations

from .graph import Graph


def build_stub_map() -> Graph:
    """Return a Graph with ~15 Chennai-area nodes connected by realistic roads."""
    g = Graph()

    # ── Nodes (node_id, lat, lon, label) ────────────────────────────────────
    nodes = [
        ("CHN_CTR",  13.0827, 80.2707, "Chennai Central"),
        ("ANNA_NGR", 13.0850, 80.2101, "Anna Nagar"),
        ("T_NGR",    13.0358, 80.2330, "T. Nagar"),
        ("ADYAR",    12.9982, 80.2537, "Adyar"),
        ("VELACHRY",  12.9815, 80.2209, "Velachery"),
        ("TAMBARAM", 12.9249, 80.1000, "Tambaram"),
        ("CHROMPT",  13.1395, 80.2362, "Chrompet"),
        ("PORUR",    13.0350, 80.1568, "Porur"),
        ("AMBATTUR", 13.1142, 80.1637, "Ambattur"),
        ("PERAMBUR", 13.1164, 80.2435, "Perambur"),
        ("ENNORE",   13.2165, 80.3191, "Ennore"),
        ("KELAMBKM", 12.9816, 80.0728, "Kelambakkam"),
        ("OMR_CHK",  12.9000, 80.2274, "OMR Checkpoint"),
        ("AVADI",    13.1060, 80.0990, "Avadi"),
        ("SHOLINGNR",13.2230, 80.2975, "Sholinganallur"),
    ]

    for nid, lat, lon, label in nodes:
        g.add_node(nid, lat, lon, label)

    # ── Edges (undirected; distances in km, approx road distance) ───────────
    edges = [
        # Central connectivity
        ("CHN_CTR",  "ANNA_NGR",  9.5),
        ("CHN_CTR",  "T_NGR",     7.2),
        ("CHN_CTR",  "PERAMBUR",  5.8),
        ("CHN_CTR",  "ENNORE",   19.0),
        # North
        ("ANNA_NGR", "AMBATTUR",  8.0),
        ("ANNA_NGR", "PERAMBUR",  4.5),
        ("PERAMBUR", "ENNORE",   11.5),
        ("AMBATTUR", "AVADI",     7.0),
        ("AMBATTUR", "PORUR",     9.8),
        # South / Inner
        ("T_NGR",    "ADYAR",     5.5),
        ("T_NGR",    "VELACHRY",  7.0),
        ("T_NGR",    "PORUR",    12.0),
        ("ADYAR",    "VELACHRY",  4.8),
        ("ADYAR",    "OMR_CHK",  10.2),
        ("VELACHRY", "TAMBARAM",  8.5),
        ("VELACHRY", "OMR_CHK",   7.0),
        ("TAMBARAM", "KELAMBKM",  9.3),
        ("TAMBARAM", "PORUR",    13.0),
        # South East / OMR
        ("OMR_CHK",  "SHOLINGNR",  6.0),
        ("OMR_CHK",  "KELAMBKM",   9.0),
        ("SHOLINGNR","ENNORE",    32.0),   # coastal bypass
        # West
        ("PORUR",    "AVADI",    13.5),
        ("PORUR",    "KELAMBKM", 20.0),
        # Emergency services hub
        ("CHN_CTR",  "CHROMPT",   7.4),
        ("CHROMPT",  "T_NGR",     4.8),
        ("CHROMPT",  "PERAMBUR",  6.2),
    ]

    for from_id, to_id, dist in edges:
        g.add_edge(from_id, to_id, dist)

    return g


# Singleton — loaded once; routing endpoint reuses this
_STUB_MAP: Graph | None = None


def get_stub_map() -> Graph:
    """Return cached stub map (loaded on first call)."""
    global _STUB_MAP
    if _STUB_MAP is None:
        _STUB_MAP = build_stub_map()
    return _STUB_MAP

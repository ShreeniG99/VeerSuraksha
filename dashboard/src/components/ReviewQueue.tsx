/**
 * ReviewQueue — T18 (Kavalan redesign)
 *
 * Priority formula (per CLAUDE.md DSA table):
 *   priority = risk × severity(crisisLevel) × (1 + velocity) × recency_decay(age)
 *
 * Layout: incident list (scrollable) | Chennai incident map overview panel
 *
 * Design: Kavalan — Tamil Nadu SDMA ops room aesthetic.
 *   Full-border cards (no side-stripe), OKLCH action colours,
 *   inline SVG Chennai zone map with ripple animations.
 */

import { useMemo, useState } from 'react';
import { useReviewFeed } from '../hooks/useReviewFeed';
import {
  type Action,
  type CrisisLevel,
  type FlagItem,
  type WsStatus,
} from '../types';
import styles from './ReviewQueue.module.css';

// ── Priority maths ────────────────────────────────────────────────────────────

const SEVERITY: Record<CrisisLevel, number> = {
  SOFT: 0.8,
  MODERATE: 1.0,
  FULL: 1.3,
};

function priority(item: FlagItem): number {
  const sev      = SEVERITY[item.crisisLevel] ?? 1.0;
  const ageHours = (Date.now() - new Date(item.timestamp).getTime()) / 3_600_000;
  const recency  = Math.exp(-ageHours / 2);
  return item.risk * sev * (1 + item.velocity) * recency;
}

// ── Constants ─────────────────────────────────────────────────────────────────

const ACTION_LABEL: Record<Action, string> = {
  HARD_BLOCK: 'HARD BLOCK',
  SOFT_BLOCK: 'SOFT BLOCK',
  FLAG:       'FLAG',
  LOG:        'LOG',
  UNVERIFIED: 'UNVERIFIED',
};

const FILTER_OPTIONS: Array<Action | 'ALL'> = [
  'ALL', 'HARD_BLOCK', 'SOFT_BLOCK', 'FLAG', 'UNVERIFIED',
];

const FILTER_LABEL: Record<Action | 'ALL', string> = {
  ALL:        'All',
  HARD_BLOCK: 'Hard Block',
  SOFT_BLOCK: 'Soft Block',
  FLAG:       'Flagged',
  UNVERIFIED: 'Unverified',
  LOG:        'Log',
};

// ── Chennai zone map data ─────────────────────────────────────────────────────
// Approximate zone positions on a 200×260 SVG canvas (north at top).

const ZONE_NODES = [
  { id: 'AMB', label: 'Ambattur',    x: 42,  y: 30  },
  { id: 'ANN', label: 'Anna Nagar',  x: 70,  y: 60  },
  { id: 'CTR', label: 'Central',     x: 128, y: 48  },
  { id: 'MYL', label: 'Mylapore',    x: 122, y: 106 },
  { id: 'TNG', label: 'T. Nagar',    x: 82,  y: 114 },
  { id: 'GUI', label: 'Guindy',      x: 88,  y: 148 },
  { id: 'ADY', label: 'Adyar',       x: 112, y: 170 },
  { id: 'VEL', label: 'Velachery',   x: 104, y: 194 },
  { id: 'CHR', label: 'Chromepet',   x: 66,  y: 208 },
  { id: 'TAM', label: 'Tambaram',    x: 76,  y: 232 },
];

const ZONE_ROADS: [string, string][] = [
  ['AMB', 'ANN'], ['ANN', 'CTR'], ['CTR', 'MYL'], ['MYL', 'TNG'],
  ['TNG', 'ANN'], ['TNG', 'GUI'], ['GUI', 'ADY'], ['ADY', 'VEL'],
  ['VEL', 'CHR'], ['CHR', 'TAM'], ['GUI', 'CHR'], ['MYL', 'ADY'],
];

// ── Chennai map SVG ───────────────────────────────────────────────────────────

interface ChennaiMapProps {
  hotZones:      string[];  // zone IDs with any incident
  criticalZones: string[];  // HARD_BLOCK zones
}

function ChennaiMap({ hotZones, criticalZones }: ChennaiMapProps) {
  return (
    <svg
      className={styles.mapSvg}
      viewBox="0 0 200 260"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="Chennai incident map"
    >
      {/* Background */}
      <rect width="200" height="260" fill="oklch(0.09 0.012 52)" rx="6" />

      {/* Subtle grid — street suggestion */}
      {[40, 80, 120, 160].map(x => (
        <line key={`vg${x}`} x1={x} y1="0" x2={x} y2="260"
          stroke="oklch(0.18 0.010 52)" strokeWidth="0.5" strokeDasharray="2 7" />
      ))}
      {[40, 80, 120, 160, 200, 240].map(y => (
        <line key={`hg${y}`} x1="0" y1={y} x2="200" y2={y}
          stroke="oklch(0.18 0.010 52)" strokeWidth="0.5" strokeDasharray="2 7" />
      ))}

      {/* Road connections */}
      {ZONE_ROADS.map(([aId, bId], i) => {
        const na = ZONE_NODES.find(n => n.id === aId)!;
        const nb = ZONE_NODES.find(n => n.id === bId)!;
        return (
          <line key={i}
            x1={na.x} y1={na.y} x2={nb.x} y2={nb.y}
            stroke="oklch(0.24 0.012 52)" strokeWidth="1.2" strokeLinecap="round"
          />
        );
      })}

      {/* Ripple animations for active zones — deterministic delays by index */}
      {hotZones.map((zoneId, idx) => {
        const node = ZONE_NODES.find(n => n.id === zoneId);
        if (!node) return null;
        const isCritical = criticalZones.includes(zoneId);
        const color = isCritical ? 'oklch(0.62 0.26 22)' : 'oklch(0.74 0.23 42)';
        const d1 = `${(idx * 0.3) % 1.2}s`;
        const d2 = `${((idx * 0.3) + 0.5) % 1.2}s`;
        return (
          <g key={`ripple-${zoneId}`}>
            <circle cx={node.x} cy={node.y} r="7"
              stroke={color} strokeWidth="1" fill="none" opacity="0"
              style={{ animation: `rippleOut 2.4s ease-out ${d1} infinite` }}
            />
            <circle cx={node.x} cy={node.y} r="13"
              stroke={color} strokeWidth="0.6" fill="none" opacity="0"
              style={{ animation: `rippleOut 2.4s ease-out ${d2} infinite` }}
            />
          </g>
        );
      })}

      {/* Zone nodes */}
      {ZONE_NODES.map(node => {
        const isHot      = hotZones.includes(node.id);
        const isCritical = criticalZones.includes(node.id);
        const stroke = isCritical
          ? 'oklch(0.62 0.26 22)'
          : isHot
          ? 'oklch(0.74 0.23 42)'
          : 'oklch(0.28 0.016 52)';
        const fill = isCritical
          ? 'oklch(0.62 0.26 22 / 0.22)'
          : isHot
          ? 'oklch(0.74 0.23 42 / 0.18)'
          : 'transparent';
        return (
          <g key={node.id}>
            <circle cx={node.x} cy={node.y} r="5" fill={fill} stroke={stroke} strokeWidth="1.2" />
            <circle cx={node.x} cy={node.y} r="1.8" fill={stroke} />
            <text x={node.x + 7} y={node.y + 1}
              fill="oklch(0.50 0.010 68)" fontSize="5.5"
              fontFamily="var(--font-mono)" dominantBaseline="middle"
            >
              {node.label}
            </text>
          </g>
        );
      })}

      {/* Labels */}
      <text x="148" y="82" fill="oklch(0.25 0.012 220)"
        fontSize="5" fontFamily="var(--font-label)" letterSpacing="0.12em">
        BAY OF BENGAL
      </text>
      <text x="175" y="250" fill="oklch(0.28 0.010 52)"
        fontSize="7" fontFamily="var(--font-mono)">N↑</text>
    </svg>
  );
}

// ── Sub-components ────────────────────────────────────────────────────────────

function WsIndicator({ status }: { status: WsStatus }) {
  return (
    <span className={`${styles.wsIndicator} ${styles[`ws_${status}`]}`}>
      <span className={styles.wsDot} />
      {status === 'connected'    ? 'LIVE'
       : status === 'connecting' ? 'CONNECTING…'
       : 'RECONNECTING…'}
    </span>
  );
}

function RelativeTime({ iso }: { iso: string }) {
  const ms   = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(ms / 60_000);
  const hrs  = Math.floor(mins / 60);
  const label =
    mins < 1   ? 'just now' :
    mins < 60  ? `${mins}m ago` :
    hrs  < 24  ? `${hrs}h ago` :
    new Date(iso).toLocaleDateString();
  return <time dateTime={iso} className={styles.time}>{label}</time>;
}

interface FlagCardProps {
  item:     FlagItem;
  onSelect: (jobId: string) => void;
  isNew:    boolean;
  rank:     number;
}

function FlagCard({ item, onSelect, isNew, rank }: FlagCardProps) {
  const cls = [
    styles.card,
    styles[`action_${item.action}`],
    isNew ? styles.cardNew : '',
  ].join(' ');

  const truncated =
    item.transcript.length > 160
      ? item.transcript.slice(0, 160) + '…'
      : item.transcript;

  const riskPct = Math.round(item.risk * 100);

  return (
    <button
      className={cls}
      onClick={() => onSelect(item.jobId)}
      aria-label={`Review flag: ${item.action}, risk ${riskPct}%`}
    >
      <div className={styles.cardRank}>
        <span className={styles.rankNum}>{String(rank).padStart(2, '0')}</span>
      </div>

      <div className={styles.cardBody}>
        <div className={styles.cardHeader}>
          <span className={`${styles.actionBadge} ${styles[`badge_${item.action}`]}`}>
            {ACTION_LABEL[item.action]}
          </span>
          <span className={`${styles.crisisBadge} ${styles[`crisis_${item.crisisLevel}`]}`}>
            {item.crisisLevel}
          </span>
          {item.matchedRumourId && (
            <span className={styles.rumourBadge} title={`Known rumour: ${item.matchedRumourId}`}>
              ⚠ Rumour
            </span>
          )}
          <RelativeTime iso={item.timestamp} />
        </div>

        <p className={styles.transcript}>{truncated}</p>

        <div className={styles.cardFooter}>
          <div className={styles.gaugeWrap}>
            <div className={styles.gauge}>
              <div
                className={`${styles.gaugeBar} ${styles[`gaugeFill_${item.action}`]}`}
                style={{ width: `${riskPct}%` }}
              />
            </div>
            <span className={styles.riskNum}>{riskPct}%</span>
          </div>

          <div className={styles.statPair}>
            <span className={styles.statLabel}>P(FAKE)</span>
            <span className={styles.statVal}>{(item.pFake * 100).toFixed(0)}%</span>
          </div>
          <div className={styles.statPair}>
            <span className={styles.statLabel}>VELOCITY</span>
            <span className={styles.statVal}>{(item.velocity * 100).toFixed(0)}%</span>
          </div>
          <div className={styles.statPair}>
            <span className={styles.statLabel}>ASR</span>
            <span className={styles.statVal}>{item.asr_model.toUpperCase()}</span>
          </div>
        </div>
      </div>
    </button>
  );
}

// ── Overview panel ────────────────────────────────────────────────────────────

function OverviewPanel({ items }: { items: FlagItem[] }) {
  const counts = {
    HARD_BLOCK:  items.filter(i => i.action === 'HARD_BLOCK').length,
    SOFT_BLOCK:  items.filter(i => i.action === 'SOFT_BLOCK').length,
    FLAG:        items.filter(i => i.action === 'FLAG').length,
    UNVERIFIED:  items.filter(i => i.action === 'UNVERIFIED').length,
    LOG:         items.filter(i => i.action === 'LOG').length,
  };

  const total = items.length || 1;

  // Pin hot/critical zones to the first items in the queue for the stub view.
  const hotZones      = ZONE_NODES.slice(0, Math.min(items.length, 5)).map(n => n.id);
  const criticalZones = counts.HARD_BLOCK > 0
    ? [ZONE_NODES[2].id, ZONE_NODES[4].id]
    : [];

  const avgRisk = items.length > 0
    ? items.reduce((acc, i) => acc + i.risk, 0) / items.length
    : 0;

  const riskClass =
    avgRisk > 0.70 ? styles.danger :
    avgRisk > 0.45 ? styles.warning :
    styles.safe;

  return (
    <div className={styles.overview}>
      <span className={styles.overviewTitle}>INCIDENT MAP — CHENNAI</span>

      <div className={styles.mapWrap}>
        <ChennaiMap hotZones={hotZones} criticalZones={criticalZones} />
      </div>

      <div className={styles.overviewStats}>
        <div className={styles.overviewStatRow}>
          <span className={styles.overviewStatLabel}>Avg Risk</span>
          <span className={`${styles.overviewStatVal} ${riskClass}`}>
            {(avgRisk * 100).toFixed(0)}%
          </span>
        </div>

        <div className={styles.overviewStatRow}>
          <span className={styles.overviewStatLabel}>Hard Blocks</span>
          <span className={`${styles.overviewStatVal} ${counts.HARD_BLOCK > 0 ? styles.danger : ''}`}>
            {counts.HARD_BLOCK}
          </span>
        </div>

        {/* Action distribution bar */}
        <div className={styles.distBar}>
          {(['HARD_BLOCK', 'SOFT_BLOCK', 'FLAG', 'UNVERIFIED', 'LOG'] as Action[]).map(action => (
            <div
              key={action}
              className={`${styles.distSegment} ${styles[`seg_${action}`]}`}
              style={{ width: `${(counts[action] / total) * 100}%` }}
            />
          ))}
        </div>

        <div className={styles.overviewStatRow}>
          <span className={styles.overviewStatLabel}>Total</span>
          <span className={styles.overviewStatVal}>{items.length}</span>
        </div>
      </div>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

interface ReviewQueueProps {
  onSelectFlag: (jobId: string) => void;
}

export function ReviewQueue({ onSelectFlag }: ReviewQueueProps) {
  const { items, wsStatus } = useReviewFeed();
  const [filter, setFilter]   = useState<Action | 'ALL'>('ALL');
  const [newIds] = useState<Set<string>>(new Set());

  const sorted = useMemo(() => {
    const filtered =
      filter === 'ALL' ? items : items.filter(i => i.action === filter);
    return [...filtered].sort((a, b) => priority(b) - priority(a));
  }, [items, filter]);

  const urgentCount = items.filter(
    i => i.action === 'HARD_BLOCK' || i.action === 'SOFT_BLOCK',
  ).length;

  return (
    <div className={styles.root}>
      {/* Header */}
      <header className={styles.header}>
        <div className={styles.headerLeft}>
          <h1 className={styles.title}>Review Queue</h1>
          {urgentCount > 0 && (
            <span className={styles.urgentPill}>{urgentCount} urgent</span>
          )}
        </div>
        <div className={styles.headerRight}>
          <span className={styles.itemCount}>
            {sorted.length} item{sorted.length !== 1 ? 's' : ''}
          </span>
          <WsIndicator status={wsStatus} />
        </div>
      </header>

      {/* Priority legend */}
      <div className={styles.legend}>
        <span className={styles.legendText}>
          Priority: <code>risk × severity × (1 + velocity) × e<sup>−age/2h</sup></code>
        </span>
      </div>

      {/* Filter tabs */}
      <div className={styles.filterBar} role="tablist" aria-label="Filter flags">
        {FILTER_OPTIONS.map(opt => (
          <button
            key={opt}
            role="tab"
            aria-selected={filter === opt}
            className={[
              styles.filterTab,
              filter === opt ? styles.filterTabActive : '',
              opt !== 'ALL' ? styles[`filterTab_${opt}`] : '',
            ].join(' ')}
            onClick={() => setFilter(opt)}
          >
            {FILTER_LABEL[opt]}
            {opt !== 'ALL' && (
              <span className={styles.filterCount}>
                {items.filter(i => i.action === opt).length}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Body: list + overview */}
      <div className={styles.body}>
        <div className={styles.list} role="list">
          {sorted.length === 0 ? (
            <div className={styles.empty}>
              <span className={styles.emptyTamil}>அமைதி</span>
              <p>Queue is clear</p>
            </div>
          ) : (
            sorted.map((item, idx) => (
              <div role="listitem" key={item.jobId}>
                <FlagCard
                  item={item}
                  onSelect={onSelectFlag}
                  isNew={newIds.has(item.jobId)}
                  rank={idx + 1}
                />
              </div>
            ))
          )}
        </div>

        <OverviewPanel items={items} />
      </div>
    </div>
  );
}

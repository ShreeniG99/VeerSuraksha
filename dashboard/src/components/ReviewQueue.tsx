/**
 * ReviewQueue — T18
 *
 * Live priority-sorted feed of flagged content items.
 *
 * Priority formula (per CLAUDE.md DSA table):
 *   priority = risk × severity(crisisLevel) × (1 + velocity) × recency_decay(age)
 *
 * Severity: SOFT=0.8, MODERATE=1.0, FULL=1.3
 * Recency:  exp(−age_hours / 2)  — half-life 2 hours
 *
 * Feed: WebSocket from app-api /ws/flags (T22); mock stream in DEV.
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
  HARD_BLOCK:  'HARD BLOCK',
  SOFT_BLOCK:  'SOFT BLOCK',
  FLAG:        'FLAG',
  LOG:         'LOG',
  UNVERIFIED:  'UNVERIFIED',
};

const FILTER_OPTIONS: Array<Action | 'ALL'> = [
  'ALL', 'HARD_BLOCK', 'SOFT_BLOCK', 'FLAG', 'UNVERIFIED',
];

const FILTER_LABEL: Record<Action | 'ALL', string> = {
  ALL:         'All',
  HARD_BLOCK:  'Hard Block',
  SOFT_BLOCK:  'Soft Block',
  FLAG:        'Flagged',
  UNVERIFIED:  'Unverified',
  LOG:         'Log',
};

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
}

function FlagCard({ item, onSelect, isNew }: FlagCardProps) {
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
      {/* Top row: badge + meta */}
      <div className={styles.cardHeader}>
        <span className={`${styles.actionBadge} ${styles[`badge_${item.action}`]}`}>
          {ACTION_LABEL[item.action]}
        </span>

        <span className={`${styles.crisisBadge} ${styles[`crisis_${item.crisisLevel}`]}`}>
          {item.crisisLevel}
        </span>

        {item.matchedRumourId && (
          <span className={styles.rumourBadge} title={`Known rumour: ${item.matchedRumourId}`}>
            ⚠ Known Rumour
          </span>
        )}

        <RelativeTime iso={item.timestamp} />
      </div>

      {/* Transcript */}
      <p className={styles.transcript}>{truncated}</p>

      {/* Risk gauge + stats */}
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
          <span className={styles.statVal}>
            {(item.pFake * 100).toFixed(0)}%
          </span>
        </div>

        <div className={styles.statPair}>
          <span className={styles.statLabel}>VELOCITY</span>
          <span className={styles.statVal}>
            {(item.velocity * 100).toFixed(0)}%
          </span>
        </div>

        <div className={styles.statPair}>
          <span className={styles.statLabel}>ASR</span>
          <span className={styles.statVal}>{item.asr_model.toUpperCase()}</span>
        </div>
      </div>
    </button>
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

  // Count unreviewed high-severity items for the header
  const urgentCount = items.filter(
    i => i.action === 'HARD_BLOCK' || i.action === 'SOFT_BLOCK',
  ).length;

  return (
    <div className={styles.root}>
      {/* Header */}
      <header className={styles.header}>
        <div className={styles.headerLeft}>
          <h1 className={styles.title}>
            <span className={styles.titleAccent}>▎</span>
            REVIEW QUEUE
          </h1>
          {urgentCount > 0 && (
            <span className={styles.urgentPill}>
              {urgentCount} urgent
            </span>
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

      {/* Queue list */}
      <div className={styles.list} role="list">
        {sorted.length === 0 ? (
          <div className={styles.empty}>
            <span className={styles.emptyIcon}>◎</span>
            <p>No items in queue</p>
          </div>
        ) : (
          sorted.map(item => (
            <div role="listitem" key={item.jobId}>
              <FlagCard
                item={item}
                onSelect={onSelectFlag}
                isNew={newIds.has(item.jobId)}
              />
            </div>
          ))
        )}
      </div>
    </div>
  );
}

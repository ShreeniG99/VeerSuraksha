/**
 * CrisisControl — T20 (Kavalan redesign)
 *
 * Gov/admin interface to set the active crisis level.
 *
 * Design changes from baseline:
 *   - data-level on root drives full-surface colour treatment (FULL = red-tinted bg)
 *   - Cards use full border + bg tint; no border-top-width accent stripe
 *   - Tamil label added to each level card
 *   - Confirm modal uses risk-hard-* CSS vars throughout
 *
 * Safety invariants: two-step confirm for FULL, audit trail note — unchanged.
 */

import { useState } from 'react';
import { type CrisisLevel } from '../types';
import styles from './CrisisControl.module.css';

// ── Level metadata ────────────────────────────────────────────────────────────

interface LevelMeta {
  label:       string;
  tamil:       string;    // Tamil script label
  severity:    string;
  multiplier:  string;
  description: string;
  effects:     string[];
}

const LEVELS: Record<CrisisLevel, LevelMeta> = {
  SOFT: {
    label:       'SOFT',
    tamil:       'மென்மையான',
    severity:    'Monitoring',
    multiplier:  '0.8×',
    description: 'Reduced-risk mode. Only highest-confidence misinformation is hard-blocked.',
    effects: [
      'Severity multiplier: 0.8×',
      'Risk < 0.56 → LOG (buffered)',
      'SOS + gov channels: always pass',
      'Emergency services: unrestricted',
    ],
  },
  MODERATE: {
    label:       'MODERATE',
    tamil:       'மிதமான',
    severity:    'Elevated',
    multiplier:  '1.0×',
    description: 'Standard crisis mode. FLAG and SOFT_BLOCK enforced; human review queue active.',
    effects: [
      'Severity multiplier: 1.0×',
      'Risk ≥ 0.45 → FLAG / review queue',
      'Risk ≥ 0.70 → soft throttle',
      'SOS + gov channels: always pass',
    ],
  },
  FULL: {
    label:       'FULL',
    tamil:       'முழு அவசரநிலை',
    severity:    'Emergency',
    multiplier:  '1.3×',
    description: 'Maximum restriction. Elevated risk scores; broader content flagging.',
    effects: [
      'Severity multiplier: 1.3×',
      'Risk ≥ 0.35 → FLAG at this level',
      'HARD_BLOCK triggers at ≥ 0.65',
      'SOS + gov channels: always pass',
    ],
  },
};

const LEVEL_ORDER: CrisisLevel[] = ['SOFT', 'MODERATE', 'FULL'];

// Dot colour per level (used in inline style for the current-level indicator)
const DOT_COLOR: Record<CrisisLevel, string> = {
  SOFT:     'var(--risk-log)',
  MODERATE: 'var(--risk-flag)',
  FULL:     'var(--risk-hard)',
};

// ── Level card ────────────────────────────────────────────────────────────────

interface LevelCardProps {
  level:    CrisisLevel;
  meta:     LevelMeta;
  active:   boolean;
  pending:  boolean;
  onSelect: (l: CrisisLevel) => void;
}

function LevelCard({ level, meta, active, pending, onSelect }: LevelCardProps) {
  const cls = [
    styles.card,
    styles[`card_${level}`],
    active  ? styles.cardActive  : '',
    pending ? styles.cardPending : '',
  ].join(' ');

  return (
    <button
      className={cls}
      onClick={() => onSelect(level)}
      aria-pressed={active}
      aria-label={`Set crisis level to ${meta.label}`}
    >
      {active && <span className={styles.activeDot} />}

      <div className={styles.cardHeader}>
        <div className={styles.cardLabelBlock}>
          <span className={styles.cardLabel}>{meta.label}</span>
          <span className={styles.cardTamil}>{meta.tamil}</span>
        </div>
        <span className={styles.cardMultiplier}>{meta.multiplier}</span>
      </div>

      <p className={styles.cardSeverity}>{meta.severity}</p>
      <p className={styles.cardDesc}>{meta.description}</p>

      <ul className={styles.effectList}>
        {meta.effects.map((e, i) => (
          <li key={i} className={styles.effectItem}>{e}</li>
        ))}
      </ul>
    </button>
  );
}

// ── Main ──────────────────────────────────────────────────────────────────────

export function CrisisControl() {
  // TODO T22: load current level from GET /v1/crisis-level
  const [currentLevel, setCurrentLevel] = useState<CrisisLevel>('MODERATE');
  const [pendingLevel,  setPendingLevel] = useState<CrisisLevel | null>(null);
  const [confirmed,     setConfirmed]    = useState(false);

  const handleSelect = (level: CrisisLevel) => {
    if (level === currentLevel) return;
    if (level === 'FULL') {
      setPendingLevel(level);
      setConfirmed(false);
    } else {
      applyLevel(level);
    }
  };

  const applyLevel = (level: CrisisLevel) => {
    setCurrentLevel(level);
    setPendingLevel(null);
    // TODO T22: POST /v1/crisis-level { level }
    // TODO T22: Cosmos audit write
  };

  const cancelPending = () => {
    setPendingLevel(null);
    setConfirmed(false);
  };

  return (
    <div className={styles.root} data-level={currentLevel}>
      {/* Header */}
      <header className={styles.header}>
        <h1 className={styles.title}>Crisis Control</h1>
        <div className={styles.currentBadge}>
          <span
            className={styles.currentDot}
            style={{ background: DOT_COLOR[currentLevel] }}
          />
          <span>Active:</span>
          <span className={`${styles.currentLevel} ${styles[`level_${currentLevel}`]}`}>
            {currentLevel}
          </span>
        </div>
      </header>

      {/* Safety callout */}
      <div className={styles.safetyNote}>
        <span className={styles.safetyIcon}>◎</span>
        <span>
          SOS calls and verified government channels{' '}
          <strong>always pass</strong> regardless of crisis level — hardcoded
          bypass in restriction engine.
        </span>
      </div>

      {/* Level selector */}
      <div className={styles.levelGrid}>
        {LEVEL_ORDER.map(level => (
          <LevelCard
            key={level}
            level={level}
            meta={LEVELS[level]}
            active={level === currentLevel}
            pending={level === pendingLevel}
            onSelect={handleSelect}
          />
        ))}
      </div>

      {/* FULL confirmation modal */}
      {pendingLevel === 'FULL' && (
        <div className={styles.confirmOverlay}>
          <div className={styles.confirmBox}>
            <h2 className={styles.confirmTitle}>⚠ Confirm FULL Restriction</h2>
            <p className={styles.confirmDesc}>
              Setting crisis level to <strong>FULL</strong> will:
            </p>
            <ul className={styles.confirmList}>
              <li>Apply 1.3× severity multiplier to all risk scores</li>
              <li>Lower the FLAG threshold — more content enters the review queue</li>
              <li>Log this action to the immutable Cosmos audit record</li>
            </ul>

            <label className={styles.confirmCheck}>
              <input
                type="checkbox"
                checked={confirmed}
                onChange={e => setConfirmed(e.target.checked)}
              />
              <span>I understand this action will be recorded in the audit trail</span>
            </label>

            <div className={styles.confirmBtns}>
              <button
                className={`${styles.btn} ${styles.btnCancel}`}
                onClick={cancelPending}
              >
                Cancel
              </button>
              <button
                className={`${styles.btn} ${styles.btnConfirmFull}`}
                disabled={!confirmed}
                onClick={() => applyLevel('FULL')}
              >
                Activate FULL
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

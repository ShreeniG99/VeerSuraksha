/**
 * FlagDetail — T19 (Kavalan redesign)
 *
 * Full review panel for a single flagged item.
 * Design changes from baseline:
 *   - No side-stripe border; header bg tinted via data-action attribute
 *   - Circular SVG risk gauge (stroke-dasharray technique)
 *   - OKLCH-based SHAP highlight colours
 *   - Barlow Condensed labels, Playfair Display numerals
 *
 * Safety invariants (CLAUDE.md §1): unchanged — all human-gate logic preserved.
 */

import { useState } from 'react';
import { MOCK_FLAGS } from '../mockData';
import { type Action, type FlagItem, type ShapToken } from '../types';
import styles from './FlagDetail.module.css';

// ── Types ─────────────────────────────────────────────────────────────────────

type Decision = 'CONFIRMED_FAKE' | 'CLEARED' | null;

// ── SHAP heat-map helpers ─────────────────────────────────────────────────────
// OKLCH-tinted backgrounds for inline `style` marks.

function shapColor(importance: number): string {
  const clamped = Math.min(Math.abs(importance) / 0.5, 1);
  if (importance > 0) {
    const a = (0.12 + clamped * 0.42).toFixed(2);
    return `oklch(0.62 0.26 22 / ${a})`;
  } else {
    const a = (0.12 + clamped * 0.38).toFixed(2);
    return `oklch(0.68 0.19 148 / ${a})`;
  }
}

interface TranscriptWithShapProps {
  transcript: string;
  shapTokens: ShapToken[];
}

function TranscriptWithShap({ transcript, shapTokens }: TranscriptWithShapProps) {
  const shapMap = new Map(shapTokens.map(st => [st.token, st.importance]));
  const words   = transcript.split(/(\s+)/);

  return (
    <p className={styles.transcript}>
      {words.map((word, i) => {
        const importance = shapMap.get(word);
        if (importance !== undefined) {
          return (
            <mark
              key={i}
              className={styles.shapMark}
              style={{ background: shapColor(importance) }}
              title={`importance: ${importance > 0 ? '+' : ''}${importance.toFixed(3)}`}
            >
              {word}
            </mark>
          );
        }
        return <span key={i}>{word}</span>;
      })}
    </p>
  );
}

// ── Circular gauge ────────────────────────────────────────────────────────────
// SVG stroke-dasharray technique: circumference = 2π×r; filled = circ×risk.

interface CircularGaugeProps {
  risk:   number;
  action: Action;
}

function CircularGauge({ risk, action }: CircularGaugeProps) {
  const r      = 40;
  const circ   = 2 * Math.PI * r;       // ≈ 251.3
  const filled = circ * Math.min(risk, 1);
  const pct    = Math.round(risk * 100);

  // Action -> OKLCH colour for the text label (matches CSS vars)
  const numColors: Record<Action, string> = {
    HARD_BLOCK: 'var(--risk-hard)',
    SOFT_BLOCK: 'var(--risk-soft)',
    FLAG:       'var(--risk-flag)',
    LOG:        'var(--text-muted)',
    UNVERIFIED: 'var(--risk-unv)',
  };

  return (
    <div className={styles.gaugeWrap}>
      <svg className={styles.gaugeSvg} viewBox="0 0 96 96" fill="none" aria-hidden>
        <circle cx="48" cy="48" r={r} className={styles.gaugeTrack} />
        <circle
          cx="48" cy="48" r={r}
          className={`${styles.gaugeFill} ${styles[`gaugeFill_${action}`]}`}
          strokeDasharray={`${filled} ${circ}`}
          strokeDashoffset="0"
        />
      </svg>
      <div className={styles.gaugeText}>
        <span className={styles.gaugeNum} style={{ color: numColors[action] }}>
          {pct}
        </span>
        <span className={styles.gaugePct}>RISK</span>
      </div>
    </div>
  );
}

// ── SHAP bar chart ────────────────────────────────────────────────────────────

function ShapChart({ tokens }: { tokens: ShapToken[] }) {
  if (tokens.length === 0) {
    return (
      <p className={styles.shapEmpty}>
        No SHAP tokens — transcript too short or model abstained.
      </p>
    );
  }
  const maxAbs = Math.max(...tokens.map(t => Math.abs(t.importance)));

  return (
    <div className={styles.shapChart}>
      {tokens.map((t, i) => {
        const pct = maxAbs > 0 ? (Math.abs(t.importance) / maxAbs) * 100 : 0;
        return (
          <div key={i} className={styles.shapRow}>
            <span className={styles.shapToken}>{t.token}</span>
            <div className={styles.shapBarWrap}>
              <div
                className={`${styles.shapBar} ${
                  t.importance >= 0 ? styles.shapBarFake : styles.shapBarReal
                }`}
                style={{ width: `${pct.toFixed(1)}%` }}
              />
            </div>
            <span className={`${styles.shapVal} ${
              t.importance >= 0 ? styles.shapValFake : styles.shapValReal
            }`}>
              {t.importance > 0 ? '+' : ''}{t.importance.toFixed(3)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ── Human gate banner ─────────────────────────────────────────────────────────

function GateBanner({ action, risk }: { action: Action; risk: number }) {
  if (action === 'UNVERIFIED') {
    return (
      <div className={`${styles.banner} ${styles.bannerUnverified}`}>
        <span className={styles.bannerIcon}>⚠</span>
        <span>
          <strong>Model uncertain</strong> — confidence {(risk * 100).toFixed(0)}%
          below threshold. Human review required before any action.
        </span>
      </div>
    );
  }
  if (action === 'HARD_BLOCK') {
    return (
      <div className={`${styles.banner} ${styles.bannerHard}`}>
        <span className={styles.bannerIcon}>🔒</span>
        <span>
          <strong>Senior review trail required.</strong> Confirming logs your
          identity and timestamp to the immutable audit record.
        </span>
      </div>
    );
  }
  if (action === 'FLAG' || action === 'SOFT_BLOCK') {
    return (
      <div className={`${styles.banner} ${styles.bannerSoft}`}>
        <span className={styles.bannerIcon}>◎</span>
        <span>
          Risk <strong>{(risk * 100).toFixed(0)}%</strong> — in human review band.
          AI has not taken automatic action.
        </span>
      </div>
    );
  }
  return null;
}

// ── Action buttons ────────────────────────────────────────────────────────────

interface ActionsProps {
  item:          FlagItem;
  decision:      Decision;
  onDecide:      (d: Decision) => void;
  confirming:    boolean;
  setConfirming: (v: boolean) => void;
}

function ActionButtons({
  item, decision, onDecide, confirming, setConfirming,
}: ActionsProps) {
  if (decision) {
    return (
      <div className={styles.decisionTaken}>
        <span className={
          decision === 'CONFIRMED_FAKE' ? styles.decidedFake : styles.decidedClear
        }>
          {decision === 'CONFIRMED_FAKE' ? '✓ Confirmed as Fake' : '✓ Cleared'}
        </span>
        <span className={styles.decisionNote}>Decision logged to audit record.</span>
      </div>
    );
  }

  // HARD_BLOCK — two-step confirm
  if (item.action === 'HARD_BLOCK' && !confirming) {
    return (
      <div className={styles.actions}>
        <button
          className={`${styles.btn} ${styles.btnClear}`}
          onClick={() => onDecide('CLEARED')}
        >
          Clear Flag
        </button>
        <button
          className={`${styles.btn} ${styles.btnHardConfirm}`}
          onClick={() => setConfirming(true)}
        >
          Confirm Hard Block…
        </button>
      </div>
    );
  }

  if (item.action === 'HARD_BLOCK' && confirming) {
    return (
      <div className={styles.confirmDialog}>
        <p className={styles.confirmText}>
          This will permanently record a senior-reviewer block decision. Proceed?
        </p>
        <div className={styles.actions}>
          <button
            className={`${styles.btn} ${styles.btnCancel}`}
            onClick={() => setConfirming(false)}
          >
            Cancel
          </button>
          <button
            className={`${styles.btn} ${styles.btnFake}`}
            onClick={() => { setConfirming(false); onDecide('CONFIRMED_FAKE'); }}
          >
            Yes, Confirm Block
          </button>
        </div>
      </div>
    );
  }

  // LOG — informational, only Clear
  if (item.action === 'LOG') {
    return (
      <div className={styles.actions}>
        <button
          className={`${styles.btn} ${styles.btnClear}`}
          onClick={() => onDecide('CLEARED')}
        >
          Acknowledge &amp; Clear
        </button>
      </div>
    );
  }

  // FLAG / SOFT_BLOCK / UNVERIFIED — both options
  return (
    <div className={styles.actions}>
      <button
        className={`${styles.btn} ${styles.btnClear}`}
        onClick={() => onDecide('CLEARED')}
      >
        Clear — Not Fake
      </button>
      <button
        className={`${styles.btn} ${styles.btnFake}`}
        onClick={() => onDecide('CONFIRMED_FAKE')}
      >
        Confirm Fake
      </button>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

interface FlagDetailProps {
  jobId:  string;
  onBack: () => void;
}

export function FlagDetail({ jobId, onBack }: FlagDetailProps) {
  const [decision,   setDecision]   = useState<Decision>(null);
  const [confirming, setConfirming] = useState(false);

  // TODO T22: replace with API fetch — GET /v1/result/{jobId}
  const item: FlagItem | undefined = MOCK_FLAGS.find(f => f.jobId === jobId);

  const handleDecide = (d: Decision) => {
    setDecision(d);
    // TODO T22: POST /v1/flags/{jobId}/review { decision: d }
    // TODO T22: write Cosmos audit event
  };

  if (!item) {
    return (
      <div className={styles.root}>
        <button className={styles.backBtn} onClick={onBack}>← Queue</button>
        <p className={styles.notFound}>Flag {jobId} not found.</p>
      </div>
    );
  }

  return (
    <div className={styles.root}>
      {/* Back nav */}
      <button className={styles.backBtn} onClick={onBack}>← Queue</button>

      {/* Header — data-action drives bg tint via CSS attribute selector */}
      <header className={styles.header} data-action={item.action}>
        <div className={styles.headerTop}>
          <span className={`${styles.actionBadge} ${styles[`badge_${item.action}`]}`}>
            {item.action.replace('_', ' ')}
          </span>
          <span className={styles.crisisChip}>{item.crisisLevel}</span>
          {item.matchedRumourId && (
            <span className={styles.rumourChip}>⚠ {item.matchedRumourId}</span>
          )}
        </div>

        <div className={styles.scoreRow}>
          <CircularGauge risk={item.risk} action={item.action} />

          <div className={styles.statsGrid}>
            <div className={styles.stat}>
              <span className={styles.statKey}>P(FAKE)</span>
              <span className={styles.statVal}>{(item.pFake * 100).toFixed(1)}%</span>
            </div>
            <div className={styles.stat}>
              <span className={styles.statKey}>CONFIDENCE</span>
              <span className={styles.statVal}>{(item.maxClassProb * 100).toFixed(1)}%</span>
            </div>
            <div className={styles.stat}>
              <span className={styles.statKey}>VELOCITY</span>
              <span className={styles.statVal}>{(item.velocity * 100).toFixed(0)}%</span>
            </div>
            <div className={styles.stat}>
              <span className={styles.statKey}>ASR</span>
              <span className={styles.statVal}>{item.asr_model.toUpperCase()}</span>
            </div>
            <div className={styles.stat}>
              <span className={styles.statKey}>CRISIS</span>
              <span className={styles.statVal}>{item.crisisLevel}</span>
            </div>
            <div className={styles.stat}>
              <span className={styles.statKey}>LANG</span>
              <span className={styles.statVal}>{item.lang.toUpperCase()}</span>
            </div>
          </div>
        </div>

        {/* Model label breakdown */}
        <div className={styles.labelRow}>
          {item.labels.map(ls => (
            <div key={ls.label} className={styles.labelChip}>
              <span className={styles.labelName}>{ls.label}</span>
              <div className={styles.labelBar}>
                <div
                  className={`${styles.labelFill} ${
                    ls.label === 'FAKE' ? styles.fillFake : styles.fillReal
                  }`}
                  style={{ width: `${(ls.prob * 100).toFixed(0)}%` }}
                />
              </div>
              <span className={styles.labelProb}>{(ls.prob * 100).toFixed(0)}%</span>
            </div>
          ))}
        </div>
      </header>

      {/* Safety gate banner */}
      <GateBanner action={item.action} risk={item.risk} />

      {/* Transcript with SHAP highlights */}
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>Transcript — SHAP Highlights</h3>
        <div className={styles.transcriptBox}>
          <TranscriptWithShap
            transcript={item.transcript}
            shapTokens={item.shapTokens}
          />
        </div>
        <div className={styles.shapLegend}>
          <span className={styles.legendFake}>■ FAKE influence</span>
          <span className={styles.legendReal}>■ REAL influence</span>
        </div>
      </section>

      {/* SHAP influence chart */}
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>Top Token Influences</h3>
        <ShapChart tokens={item.shapTokens} />
      </section>

      {/* Human gate review */}
      <section className={`${styles.section} ${styles.reviewSection}`}>
        <h3 className={styles.sectionTitle}>Human Review</h3>
        <ActionButtons
          item={item}
          decision={decision}
          onDecide={handleDecide}
          confirming={confirming}
          setConfirming={setConfirming}
        />
      </section>
    </div>
  );
}

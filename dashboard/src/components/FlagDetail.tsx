/**
 * FlagDetail — T19
 *
 * Full review panel for a single flagged item.
 *
 * Displays:
 *   - Full transcript with SHAP token heat-map (inline highlights)
 *   - Risk gauge, action badge, per-model labels
 *   - SHAP influence bar chart (top tokens, sorted by |importance|)
 *   - Confirm / Clear action buttons (human gate enforcement)
 *
 * Safety invariants (CLAUDE.md §1):
 *   - FLAG / SOFT_BLOCK (0.45–0.85): human decision required; buttons enabled.
 *   - HARD_BLOCK (>0.85): senior review trail; Confirm requires acknowledgement.
 *   - UNVERIFIED (<0.60 max_class_prob): model uncertain; human review prompt.
 *   - LOG (<0.45): informational; Clear is the only action.
 *
 * API (T22): POST /v1/flags/{jobId}/review
 *   body: { decision: "CONFIRMED_FAKE" | "CLEARED", reviewNote?: string }
 * For now: stubbed with mock data lookup + local state.
 */

import { useState } from 'react';
import { MOCK_FLAGS } from '../mockData';
import { type Action, type FlagItem, type ShapToken } from '../types';
import styles from './FlagDetail.module.css';

// ── Types ─────────────────────────────────────────────────────────────────────

type Decision = 'CONFIRMED_FAKE' | 'CLEARED' | null;

const ACTION_COLOR: Record<Action, string> = {
  HARD_BLOCK: '#e53e3e',
  SOFT_BLOCK: '#ed8936',
  FLAG:       '#d69e2e',
  LOG:        '#4a5568',
  UNVERIFIED: '#805ad5',
};

// ── SHAP heat-map helpers ─────────────────────────────────────────────────────

function shapColor(importance: number): string {
  const abs = Math.abs(importance);
  const clamped = Math.min(abs / 0.5, 1);   // 0.5 = full saturation
  if (importance > 0) {
    // FAKE influence: red tint
    const alpha = 0.15 + clamped * 0.45;
    return `rgba(229, 62, 62, ${alpha.toFixed(2)})`;
  } else {
    // REAL influence: blue-green tint
    const alpha = 0.15 + clamped * 0.40;
    return `rgba(72, 187, 120, ${alpha.toFixed(2)})`;
  }
}

interface TranscriptWithShapProps {
  transcript: string;
  shapTokens: ShapToken[];
}

function TranscriptWithShap({ transcript, shapTokens }: TranscriptWithShapProps) {
  const shapMap = new Map(shapTokens.map(st => [st.token, st.importance]));
  const words   = transcript.split(/(\s+)/);   // preserve whitespace tokens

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

// ── SHAP bar chart ────────────────────────────────────────────────────────────

function ShapChart({ tokens }: { tokens: ShapToken[] }) {
  if (tokens.length === 0) {
    return (
      <p className={styles.shapEmpty}>No SHAP tokens — transcript too short or model abstained.</p>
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
                className={`${styles.shapBar} ${t.importance >= 0 ? styles.shapBarFake : styles.shapBarReal}`}
                style={{ width: `${pct.toFixed(1)}%` }}
              />
            </div>
            <span className={`${styles.shapVal} ${t.importance >= 0 ? styles.shapValFake : styles.shapValReal}`}>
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
          <strong>Model uncertain</strong> — confidence {(risk * 100).toFixed(0)}% below threshold.
          Human review required before any action.
        </span>
      </div>
    );
  }
  if (action === 'HARD_BLOCK') {
    return (
      <div className={`${styles.banner} ${styles.bannerHard}`}>
        <span className={styles.bannerIcon}>🔒</span>
        <span>
          <strong>Senior review trail required.</strong> Confirming will log your identity
          and timestamp to the immutable audit record.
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
  item:       FlagItem;
  decision:   Decision;
  onDecide:   (d: Decision) => void;
  confirming: boolean;
  setConfirming: (v: boolean) => void;
}

function ActionButtons({ item, decision, onDecide, confirming, setConfirming }: ActionsProps) {
  if (decision) {
    return (
      <div className={styles.decisionTaken}>
        <span className={decision === 'CONFIRMED_FAKE' ? styles.decidedFake : styles.decidedClear}>
          {decision === 'CONFIRMED_FAKE' ? '✓ Confirmed as Fake' : '✓ Cleared'}
        </span>
        <span className={styles.decisionNote}>Decision logged to audit record.</span>
      </div>
    );
  }

  // HARD_BLOCK requires a two-step confirm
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

  // LOG: informational — only Clear available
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

  // FLAG / SOFT_BLOCK / UNVERIFIED: both options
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
  const [decision,    setDecision]    = useState<Decision>(null);
  const [confirming,  setConfirming]  = useState(false);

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
        <button className={styles.backBtn} onClick={onBack}>← QUEUE</button>
        <p className={styles.notFound}>Flag {jobId} not found.</p>
      </div>
    );
  }

  const actionColor = ACTION_COLOR[item.action];

  return (
    <div className={styles.root}>
      {/* Back nav */}
      <button className={styles.backBtn} onClick={onBack}>← QUEUE</button>

      {/* Header */}
      <header className={styles.header} style={{ borderLeftColor: actionColor }}>
        <div className={styles.headerTop}>
          <span className={styles.actionBadge} style={{ color: actionColor, borderColor: actionColor }}>
            {item.action.replace('_', ' ')}
          </span>
          <span className={styles.crisisChip}>{item.crisisLevel}</span>
          {item.matchedRumourId && (
            <span className={styles.rumourChip}>⚠ {item.matchedRumourId}</span>
          )}
        </div>

        <div className={styles.scoreRow}>
          <div className={styles.riskBlock}>
            <span className={styles.riskNum} style={{ color: actionColor }}>
              {(item.risk * 100).toFixed(0)}
              <span className={styles.riskPct}>%</span>
            </span>
            <span className={styles.riskLabel}>RISK</span>
          </div>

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
                  className={`${styles.labelFill} ${ls.label === 'FAKE' ? styles.fillFake : styles.fillReal}`}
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
        <h3 className={styles.sectionTitle}>TRANSCRIPT — SHAP HIGHLIGHTS</h3>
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
        <h3 className={styles.sectionTitle}>TOP TOKEN INFLUENCES</h3>
        <ShapChart tokens={item.shapTokens} />
      </section>

      {/* Human gate review */}
      <section className={`${styles.section} ${styles.reviewSection}`}>
        <h3 className={styles.sectionTitle}>HUMAN REVIEW</h3>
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

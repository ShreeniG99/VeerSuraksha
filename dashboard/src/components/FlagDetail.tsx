/**
 * FlagDetail — T19 (stub)
 *
 * Full review panel: SHAP token heat-map, Confirm/Clear action buttons,
 * human-gate enforcement, audit trail write.
 *
 * Stub: renders job ID and back button; full implementation in T19.
 */

interface FlagDetailProps {
  jobId:  string;
  onBack: () => void;
}

export function FlagDetail({ jobId, onBack }: FlagDetailProps) {
  return (
    <div style={{
      padding: '32px',
      fontFamily: "'Syne', sans-serif",
      color: '#dde4ec',
      height: '100%',
    }}>
      <button
        onClick={onBack}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          color: '#7a8694',
          fontFamily: "'JetBrains Mono', monospace",
          fontSize: '0.72rem',
          letterSpacing: '0.08em',
          marginBottom: '32px',
          cursor: 'pointer',
          background: 'none',
          border: 'none',
        }}
      >
        ← BACK TO QUEUE
      </button>

      <h2 style={{ fontSize: '0.8rem', letterSpacing: '0.18em', fontWeight: 800, marginBottom: '16px', color: '#454f5c' }}>
        FLAG DETAIL — T19
      </h2>
      <p style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: '0.75rem', color: '#454f5c' }}>
        {jobId}
      </p>
      <p style={{ marginTop: '24px', color: '#454f5c', fontSize: '0.875rem' }}>
        SHAP highlights, Confirm/Clear, and audit trail coming in T19.
      </p>
    </div>
  );
}

import { useState } from 'react';
import { ReviewQueue } from './components/ReviewQueue';
import { FlagDetail } from './components/FlagDetail';
import { CrisisControl } from './components/CrisisControl';
import { useReviewFeed } from './hooks/useReviewFeed';
import './app.css';

type View = 'queue' | 'detail' | 'control';

/** Shield SVG — brand mark */
function ShieldIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path
        d="M18 3L5 8.5V18c0 7.18 5.56 13.9 13 15.5C25.44 31.9 31 25.18 31 18V8.5L18 3Z"
        stroke="currentColor" strokeWidth="1.8" fill="currentColor" fillOpacity="0.12"
      />
      <path
        d="M13 18l3.5 3.5L23 13"
        stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      />
    </svg>
  );
}

/** Radar animation — ambient live status visual */
function RadarIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" style={{ flexShrink: 0 }}>
      <circle cx="7" cy="7" r="5.5" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1" />
      <circle cx="7" cy="7" r="3" stroke="currentColor" strokeOpacity="0.5" strokeWidth="1" />
      <circle cx="7" cy="7" r="1" fill="currentColor" />
      <line
        x1="7" y1="7" x2="7" y2="1.5"
        stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"
        style={{
          transformOrigin: '7px 7px',
          animation: 'radarSpin 3s linear infinite',
        }}
      />
    </svg>
  );
}

export default function App() {
  const [view, setView]             = useState<View>('queue');
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const { items, wsStatus }         = useReviewFeed();

  const criticalCount = items.filter(i => i.action === 'HARD_BLOCK' && !i.reviewedBy).length;
  const pendingCount  = items.filter(i => !i.reviewedBy).length;
  const crisisLevel   = items[0]?.crisisLevel ?? 'SOFT';

  const handleSelectFlag = (jobId: string) => {
    setSelectedJobId(jobId);
    setView('detail');
  };

  const handleBack = () => {
    setSelectedJobId(null);
    setView('queue');
  };

  const wsLabel: Record<string, string> = {
    connected:    'LIVE',
    connecting:   'CONNECTING',
    disconnected: 'OFFLINE',
  };

  return (
    <div className="app-root">
      <nav className="sidebar" role="navigation" aria-label="Main navigation">

        {/* Brand */}
        <div className="sidebar-brand">
          <div className="brand-lockup">
            <ShieldIcon className="brand-shield" />
            <div className="brand-text">
              <span className="brand-name">VEERSURAKSHA</span>
              <span className="brand-tamil">வீரசுரக்ஷ</span>
            </div>
          </div>
          <div className="live-indicator" role="status" aria-label={`WebSocket ${wsStatus}`}>
            <span className="live-dot" data-status={wsStatus} aria-hidden />
            <RadarIcon />
            <span className="live-label">{wsLabel[wsStatus] ?? 'UNKNOWN'}</span>
          </div>
        </div>

        {/* Navigation */}
        <div className="sidebar-nav">
          <button
            className={`nav-item ${view === 'queue' || view === 'detail' ? 'nav-active' : ''}`}
            onClick={() => { setView('queue'); setSelectedJobId(null); }}
          >
            <svg className="nav-icon" viewBox="0 0 16 16" fill="none" aria-hidden>
              <rect x="1" y="2"   width="14" height="2.2" rx="1" fill="currentColor"/>
              <rect x="1" y="6.9" width="14" height="2.2" rx="1" fill="currentColor" opacity="0.65"/>
              <rect x="1" y="11.8" width="9" height="2.2" rx="1" fill="currentColor" opacity="0.35"/>
            </svg>
            Incident Queue
            {criticalCount > 0 && (
              <span className="nav-badge" aria-label={`${criticalCount} critical`}>{criticalCount}</span>
            )}
          </button>

          <button
            className={`nav-item ${view === 'control' ? 'nav-active' : ''}`}
            onClick={() => setView('control')}
          >
            <svg className="nav-icon" viewBox="0 0 16 16" fill="none" aria-hidden>
              <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.4"/>
              <circle cx="8" cy="8" r="2.4" fill="currentColor"/>
              <line x1="8" y1="1.5" x2="8" y2="4.8"  stroke="currentColor" strokeWidth="1.4"/>
              <line x1="8" y1="11.2" x2="8" y2="14.5" stroke="currentColor" strokeWidth="1.4"/>
              <line x1="1.5" y1="8" x2="4.8" y2="8"  stroke="currentColor" strokeWidth="1.4"/>
              <line x1="11.2" y1="8" x2="14.5" y2="8" stroke="currentColor" strokeWidth="1.4"/>
            </svg>
            Crisis Control
          </button>
        </div>

        {/* System stats strip */}
        <div className="sidebar-stats">
          <div className="stat-row">
            <span className="stat-label">Pending Review</span>
            <span className="stat-val">{pendingCount}</span>
          </div>
          <div className="stat-row">
            <span className="stat-label">Crisis Level</span>
            <span className="stat-val" data-level={crisisLevel}>{crisisLevel}</span>
          </div>
          <div className="stat-row">
            <span className="stat-label">Hard Blocks</span>
            <span className="stat-val" data-level={criticalCount > 0 ? 'FULL' : 'SOFT'}>
              {criticalCount}
            </span>
          </div>
        </div>

      </nav>

      {/* Main view */}
      <main className="main-content">
        {(view === 'queue') && (
          <div className="view-enter" key="queue">
            <ReviewQueue onSelectFlag={handleSelectFlag} />
          </div>
        )}
        {view === 'detail' && selectedJobId && (
          <div className="view-enter" key="detail">
            <FlagDetail jobId={selectedJobId} onBack={handleBack} />
          </div>
        )}
        {view === 'control' && (
          <div className="view-enter" key="control">
            <CrisisControl />
          </div>
        )}
      </main>
    </div>
  );
}

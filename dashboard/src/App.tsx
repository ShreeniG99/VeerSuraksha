/**
 * App — dashboard shell.
 *
 * Simple state-based view routing (no router library needed at this scale).
 * Views: queue → detail (T19) | control (T20)
 */

import { useState } from 'react';
import { ReviewQueue } from './components/ReviewQueue';
import { FlagDetail } from './components/FlagDetail';
import { CrisisControl } from './components/CrisisControl';
import './app.css';

type View = 'queue' | 'detail' | 'control';

export default function App() {
  const [view, setView]               = useState<View>('queue');
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);

  const handleSelectFlag = (jobId: string) => {
    setSelectedJobId(jobId);
    setView('detail');
  };

  const handleBack = () => {
    setSelectedJobId(null);
    setView('queue');
  };

  return (
    <div className="app-root">
      {/* Sidebar nav */}
      <nav className="sidebar">
        <div className="sidebar-logo">
          <span className="logo-mark">▲</span>
          <span className="logo-text">VEER<br />SURAKSHA</span>
        </div>

        <button
          className={`nav-item ${view === 'queue' ? 'nav-active' : ''}`}
          onClick={() => setView('queue')}
          title="Review Queue"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
            <rect x="1" y="2" width="14" height="2.5" rx="1" fill="currentColor" opacity="0.9"/>
            <rect x="1" y="6.75" width="14" height="2.5" rx="1" fill="currentColor" opacity="0.6"/>
            <rect x="1" y="11.5" width="9" height="2.5" rx="1" fill="currentColor" opacity="0.35"/>
          </svg>
          <span>Queue</span>
        </button>

        <button
          className={`nav-item ${view === 'control' ? 'nav-active' : ''}`}
          onClick={() => setView('control')}
          title="Crisis Control"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
            <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.5"/>
            <circle cx="8" cy="8" r="2.5" fill="currentColor"/>
            <line x1="8" y1="1.5" x2="8" y2="4.5"  stroke="currentColor" strokeWidth="1.5"/>
            <line x1="8" y1="11.5" x2="8" y2="14.5" stroke="currentColor" strokeWidth="1.5"/>
            <line x1="1.5" y1="8" x2="4.5" y2="8"  stroke="currentColor" strokeWidth="1.5"/>
            <line x1="11.5" y1="8" x2="14.5" y2="8" stroke="currentColor" strokeWidth="1.5"/>
          </svg>
          <span>Control</span>
        </button>
      </nav>

      {/* Main view */}
      <main className="main-content">
        {view === 'queue' && (
          <ReviewQueue onSelectFlag={handleSelectFlag} />
        )}
        {view === 'detail' && selectedJobId && (
          <FlagDetail jobId={selectedJobId} onBack={handleBack} />
        )}
        {view === 'control' && (
          <CrisisControl />
        )}
      </main>
    </div>
  );
}

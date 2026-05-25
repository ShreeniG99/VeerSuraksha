/**
 * Shared types for the VeerSuraksha dashboard.
 * Mirror the ML service PipelineResult shape (ml-service/app/schemas.py).
 */

export type Action =
  | 'HARD_BLOCK'
  | 'SOFT_BLOCK'
  | 'FLAG'
  | 'LOG'
  | 'UNVERIFIED';

export type CrisisLevel = 'SOFT' | 'MODERATE' | 'FULL';

export interface LabelScore {
  label: string;
  prob: number;
}

export interface ShapToken {
  token: string;
  importance: number;
}

/** One flagged content item surfaced by the pipeline. */
export interface FlagItem {
  jobId: string;
  transcript: string;       // Tamil / Tanglish text
  lang: string;
  risk: number;             // 0..1
  pFake: number;
  maxClassProb: number;
  action: Action;
  crisisLevel: CrisisLevel;
  velocity: number;         // 0..1 normalised forwards-in-window
  asr_confidence: number;
  asr_model: string;
  labels: LabelScore[];
  shapTokens: ShapToken[];
  matchedRumourId: string | null;
  timestamp: string;        // ISO-8601
  reviewedBy?: string;      // set when a human acts on it
}

export type WsStatus = 'connecting' | 'connected' | 'disconnected';

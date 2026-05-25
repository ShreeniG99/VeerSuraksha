/**
 * Mock flag items for development / demo.
 * Uses real Tamil crisis keywords from CLAUDE.md.
 */

import { type FlagItem } from './types';

const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

export const MOCK_FLAGS: FlagItem[] = [
  {
    jobId: 'mock-001',
    transcript:
      'சென்னையில் பெரிய கலவரம் நடக்கிறது. மூன்று பேர் இறந்தனர் என்று வதந்தி பரவுகிறது. ' +
      'உடனே ஊரை விட்டு ஓடுங்கள்!',
    lang: 'ta',
    risk: 0.91,
    pFake: 0.88,
    maxClassProb: 0.88,
    action: 'HARD_BLOCK',
    crisisLevel: 'FULL',
    velocity: 0.72,
    asr_confidence: 0.94,
    asr_model: 'indic_conformer',
    labels: [
      { label: 'FAKE', prob: 0.88 },
      { label: 'REAL', prob: 0.12 },
    ],
    shapTokens: [
      { token: 'வதந்தி',    importance: 0.48 },
      { token: 'கலவரம்',    importance: 0.35 },
      { token: 'இறந்தனர்',  importance: 0.22 },
      { token: 'ஓடுங்கள்', importance: 0.18 },
    ],
    matchedRumourId: 'rumour-2024-cv-001',
    timestamp: ago(3),
  },
  {
    jobId: 'mock-002',
    transcript:
      'vellam vandhuruchu, government help pannala! Inga oora vittu ponga everyone!',
    lang: 'ta',
    risk: 0.78,
    pFake: 0.76,
    maxClassProb: 0.76,
    action: 'SOFT_BLOCK',
    crisisLevel: 'MODERATE',
    velocity: 0.41,
    asr_confidence: 0.87,
    asr_model: 'whisper_fallback',
    labels: [
      { label: 'FAKE', prob: 0.76 },
      { label: 'REAL', prob: 0.24 },
    ],
    shapTokens: [
      { token: 'vellam',     importance: 0.31 },
      { token: 'government', importance: 0.28 },
      { token: 'help',       importance: 0.14 },
    ],
    matchedRumourId: null,
    timestamp: ago(7),
  },
  {
    jobId: 'mock-003',
    transcript:
      'நேற்று இரவு நடந்த தீவிரவாதம் தொடர்பான வீடியோ பொய்யான என்று ' +
      'அரசாங்கம் உறுதிப்படுத்தியது. உண்மை தகவல் மட்டுமே நம்புங்கள்.',
    lang: 'ta',
    risk: 0.14,
    pFake: 0.18,
    maxClassProb: 0.82,
    action: 'LOG',
    crisisLevel: 'MODERATE',
    velocity: 0.05,
    asr_confidence: 0.97,
    asr_model: 'indic_conformer',
    labels: [
      { label: 'FAKE', prob: 0.18 },
      { label: 'REAL', prob: 0.82 },
    ],
    shapTokens: [
      { token: 'உண்மை',         importance: -0.41 },
      { token: 'அரசாங்கம்',     importance: -0.29 },
      { token: 'உறுதிப்படுத்தி', importance: -0.18 },
    ],
    matchedRumourId: null,
    timestamp: ago(12),
  },
  {
    jobId: 'mock-004',
    transcript:
      'அவசரநிலை பிரகடனம் ஆகியுள்ளது என்று சொல்கிறார்கள். ' +
      'Banks close panniduvanga, money eduthukkonga.',
    lang: 'ta',
    risk: 0.62,
    pFake: 0.64,
    maxClassProb: 0.64,
    action: 'FLAG',
    crisisLevel: 'MODERATE',
    velocity: 0.19,
    asr_confidence: 0.81,
    asr_model: 'stub',
    labels: [
      { label: 'FAKE', prob: 0.64 },
      { label: 'REAL', prob: 0.36 },
    ],
    shapTokens: [
      { token: 'அவசரநிலை',  importance: 0.38 },
      { token: 'Banks',      importance: 0.21 },
      { token: 'panniduvanga', importance: 0.15 },
    ],
    matchedRumourId: null,
    timestamp: ago(18),
  },
  {
    jobId: 'mock-005',
    transcript: 'enna nadakuthu theriyala, yaravadhu sollunga',
    lang: 'ta',
    risk: 0.52,
    pFake: 0.54,
    maxClassProb: 0.54,
    action: 'UNVERIFIED',
    crisisLevel: 'SOFT',
    velocity: 0.08,
    asr_confidence: 0.61,
    asr_model: 'whisper_fallback',
    labels: [
      { label: 'FAKE', prob: 0.54 },
      { label: 'REAL', prob: 0.46 },
    ],
    shapTokens: [],
    matchedRumourId: null,
    timestamp: ago(35),
  },
];

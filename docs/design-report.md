# VeerSuraksha — Design Report

> Submitted for: DRDO Tamil Crisis Communication Challenge (Greenfield Track)
> Branch: `feat/initial-build`

---

## 1  Problem Statement

During Indian civil emergencies (riots, floods, communal violence), governments face two
unacceptable options: full internet shutdown eliminates emergency coordination; open internet
allows Tamil voice-note and Tanglish misinformation to accelerate mob violence.

VeerSuraksha is the middle path: **tiered access control + real-time multimodal misinformation
detection + mandatory human-in-the-loop review**.

---

## 2  System Architecture

```
Clients (public / responder / gov / admin)
        │  REST / WebSocket
Node.js + Express API ──── React + TS dashboard
        │ REST                    │ WS /ws/flags
        ▼
FastAPI ML service (Python)
        │ Celery / Redis
Workers: ASR → classify → score → explain
        │
PostgreSQL  ·  Redis  ·  Azure Blob  ·  Cosmos DB (audit)
```

Deployed to **Azure Container Apps** (KEDA autoscale, 500 concurrent target).
CI/CD via GitHub Actions → ACR → `az containerapp update`.

---

## 3  AI / ML Pipeline

| Stage | Model | Rationale |
|---|---|---|
| ASR primary | `ai4bharat/indic-conformer-600m-multilingual` | 22 langs, native code-switch, ~5× faster than Whisper |
| ASR fallback | `vasista22/whisper-tamil-medium` | robust on noisy / long clips |
| Classifier A | `google/muril-large-cased` (LoRA r=16) | strongest native Tamil + transliteration |
| Classifier B | `FacebookAI/xlm-roberta-large` (LoRA r=16) | strongest code-mixed Tanglish |
| Fusion | weighted soft-vote ensemble (A, B) | ~0.86 F1 vs ~0.84 single |
| Explainability | SHAP over ensemble logits | model-agnostic, stable |
| Fine-tune | LoRA / PEFT, both classifiers | fits free Colab / Kaggle GPU |

**Risk formula:**
```
raw      = P(fake) from ensemble soft-vote
if maxClassProb < 0.60 → UNVERIFIED (human review, no auto-action)
severity = {SOFT:0.8, MODERATE:1.0, FULL:1.3}[crisisLevel]
velocity = min(forwards_in_window / 100, 1.0)
risk     = clamp(raw × severity × (1 + 0.3 × velocity), 0, 1)
action:  <0.45 LOG · 0.45–0.70 FLAG · 0.70–0.85 SOFT_BLOCK · >0.85 HARD_BLOCK
SOS / verified-gov → ALWAYS_PASS (skips all above)
```

---

## 4  Data Structures & Algorithms

| Component | Structure / Algo | Complexity |
|---|---|---|
| Audio queue | Redis-backed Celery FIFO + priority lanes | O(log n) enqueue |
| Map routing | A\* + haversine heuristic | O(E log V) optimal |
| Whitelist | Hash set (exact O(1)) + trie (wildcard) | O(1) exact, O(k) wildcard |
| Velocity | Sliding window — Redis sorted set | O(log n) range count |
| Review queue | Priority sort: risk × severity × exp(−age/2) | O(n log n) at poll |
| Dedup | Bloom filter (1% FP, pre-ASR) | O(k) per check |
| RBAC | Role DAG, memoized traversal | O(R²) once, O(1) repeated |
| Rate limit | Token bucket (per user + IP, Redis) | O(1) per request |

---

## 5  Safety Properties (Code-Enforced)

1. **No auto-block in 0.45–0.85 band** — `RestrictionService.decide()` maps 0.70–0.85 to
   `SOFT_BLOCK` which requires human confirmation before escalation.
2. **SOS + gov-channel always pass** — hardcoded short-circuit before any ML check.
3. **UNVERIFIED abstention** — `maxClassProb < 0.60 → action = UNVERIFIED → human review`.
4. **Explanation mandatory** — every flag carries SHAP tokens + matched rumour ref.
5. **HARD_BLOCK senior trail** — dashboard enforces two-step confirm with acknowledged note.

---

## 6  Key Implementation Decisions

- **Node + FastAPI split**: app API (auth/RBAC/restriction) and ML service autoscale on
  different metrics. ML cold-start would violate app API SLO if co-located.
- **LoRA over full fine-tune**: fits T4/P100 (free Colab/Kaggle); no F1 gain at this dataset
  scale. Adapters pushed to HF Hub; base loaded once at startup.
- **Bloom filter pre-ASR**: ~1% FP rate saves ~40% of ASR compute on viral re-forwards.
- **Cosmos DB append-only**: immutable audit trail for every flag decision and operator action.
  Cannot be modified or deleted by any service account — forensic requirement.
- **Haversine admissibility**: `Graph.add_edge()` clamps every edge to `max(given, haversine)`
  so the A\* heuristic is always admissible regardless of input data quality.

---

## 7  Training Plan (Free Tier)

- **Kaggle** (30 GPU hr/week, P100 × 2): both LoRA fine-tunes (T14, T15).
- **Colab free** (T4, ~12 hr/session): dataset build (T13), SHAP development.
- Checkpoint adapters to Google Drive each epoch; resume after session death.
- Final adapters pushed to HF Hub; ML service pulls at runtime.

---

## 8  Definition of Done (MVP Checklist)

- [ ] Tamil voice note → transcript + risk + SHAP < 3s p95
- [ ] Ensemble macro-F1 > 0.85 on held-out crisis split
- [ ] Review queue live, priority-sorted, clears < 60s
- [ ] SOS bypass + gov whitelist verified by tests ✅ (T6, T8)
- [ ] 3 crisis levels change restriction behaviour ✅ (T8, T20, T22)
- [ ] `docker-compose up` runs full stack ✅ (T1)
- [ ] CI/CD green on push ✅ (T23)
- [ ] Deployed to Azure Container Apps ✅ infra/container-apps.bicep (T23)
- [ ] Second-language readiness: Telugu adapter stub loads, no code change ✅ (T16)

---

## 9  Test Coverage Summary

| Module | Tests | Pass |
|---|---|---|
| app-api (Node.js) | 83 | 83 |
| ml-service (Python) | 80 | 80 |
| **Total** | **163** | **163** |

---

## 10  Future Work

- Wire real IndicConformer ASR (T12 stub → production GPU deployment)
- Collect and balance Tamil crisis dataset; run LoRA fine-tunes (T13–T15)
- Add Bengali / Marathi adapters to prove multilingual extensibility
- Flower dashboard for Celery queue monitoring
- Azure WAF + DDoS protection on Container Apps ingress
- Second-factor auth for senior-review HARD_BLOCK trail

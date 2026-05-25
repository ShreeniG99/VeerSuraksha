# CLAUDE.md — VeerSuraksha

> Behavioral context for every Claude Code session in this repo. Read fully before any code.
> Part 1 = how you work (Karpathy rules). Part 2 = what we're building (project truth).
> Part 1 overrides everything. When Part 1 and a task conflict, follow Part 1 and flag it.

---

# PART 1 — HOW YOU WORK (non-negotiable)

These four rules govern every action. They beat speed, cleverness, and completeness.

## Rule 1 — Think before coding
- State assumptions explicitly. If uncertain, ASK — never guess silently.
- When a requirement is ambiguous, present the interpretations; don't pick one quietly.
- Surface tradeoffs and inconsistencies the moment you see them.
- Push back when a simpler path exists. Stop and name what's unclear rather than generating
  200 lines of confident, wrong code.

## Rule 2 — Simplicity first
- Write the minimum code that solves the task. Nothing speculative.
- No abstractions for single-use code. No "flexibility"/"configurability" nobody asked for.
- Test: would a senior engineer call this overcomplicated? If yes, simplify.
- A script is not a framework. Don't build a class hierarchy when a function will do.

## Rule 3 — Surgical changes
- Touch only what the task requires. No drive-by refactors of adjacent code.
- Match the existing style of the file you're in.
- If you spot unrelated problems, note them — don't fix them in this change.

## Rule 4 — Goal-driven execution
- Every task has a verifiable TEST (see Part 2 task list). Loop until it passes.
- Don't declare done without running the test.
- Solve the ticket, stay local, don't wander.

## Skills to use (model-invoked when the task matches)
- `simplify` — run on any module that grows past its task; enforces Rule 2.
- `frontend-design` — ALL dashboard/React work (Tasks 18–20). Avoids generic AI UI.
- `code-reviewer` — before closing any task that ships logic (Tasks 4–8, 11–17, 22).
- `git-commit-writer` + `pr-description-writer` — one task = one clean commit/PR.
- `skill-creator` — only if a build step repeats enough to warrant a reusable skill.
- `mcp-builder` — optional, Task 23, if exposing ML service as an MCP tool.
Built-in doc skills (`docx`, `pdf`) — Task 24 report + paper.

## Reference repos (study patterns, don't blind-copy)
- `benavlabs/FastAPI-boilerplate` — async FastAPI + Pydantic V2 + SQLAlchemy 2.0 + PG + Redis.
- `iam-abbas/FastAPI-Production-Boilerplate` — layered model/repo/controller/api + Celery.
- `SteliosGian/fastapi-celery-redis-flower` — Celery + Redis + Flower for async ML inference.
- `AI4Bharat/IndicConformerASR` — ASR usage + NeMo install.
- `vasistalodagala/whisper-finetune` — Whisper Tamil fine-tune/eval (fallback ASR).
- `spranjal25/MuRIL` — MuRIL fine-tune reference for Dravidian classification.

---

# PART 2 — WHAT WE'RE BUILDING

## What it is
VeerSuraksha is a **Tamil-language crisis communication platform**. During Indian emergencies
(riots, floods, communal violence) governments choose between two bad options: full internet
shutdown (kills emergency services) or open internet (Tamil voice-note + Tanglish misinformation
fuels mob violence). VeerSuraksha is the middle path: **tiered internet access control** + **real-time
Tamil multimodal misinformation detection** + **human-in-the-loop** review.

**Greenfield build.** No legacy code. The DRDO ideation PPT is inspiration only.

## Safety principles (these are product requirements, enforced in code + tests)
1. AI NEVER auto-blocks in the 0.45–0.85 risk band. It flags; a human decides. Auto-block only
   above 0.85 AND with a senior-review trail.
2. SOS + verified-gov-channel content ALWAYS passes — hardcoded whitelist, bypasses the classifier.
3. Every flag carries an explanation (SHAP tokens + matched-rumour ref). No opaque labels.
4. Top class prob < 0.60 → label UNVERIFIED → human review, never auto-action.
5. Multilingual-ready: Tamil is pilot. New language = new adapter + dataset, no re-architecture.
   Language is always a runtime parameter, never hardcoded.

## Architecture (HLD)
```
Clients (public/responder/gov/admin)
        │ REST
Node.js + Express API ──────────────┐ app layer: JWT+MFA, RBAC, restriction
        │ REST                      │ engine (soft/moderate/full), whitelist
        ▼                           ▼
FastAPI ML service (Python)   React+TS dashboard (live flags, operator review, SHAP view)
        │ enqueue
Celery workers (Redis broker): ASR → classify → score
        │
PostgreSQL (users/flags/reviews/whitelist) · Redis (cache/queues/rate-limit/sliding-window)
Azure Blob (audio) · Cosmos DB (immutable audit log)
```
**Azure:** Container Apps (ML+API+workers, KEDA autoscale→500 concurrent) · Container Registry ·
Blob (audio, 30-day raw retention) · Cache for Redis (broker+cache+counters) · PostgreSQL Flexible
Server · Cosmos DB (append-only audit) · GitHub Actions CI/CD · App Insights + Monitor (SLO tracing).

## AI/ML stack (locked — alt rejected in one line)
| Stage | Chosen | Why | Rejected |
|---|---|---|---|
| ASR primary | `ai4bharat/indic-conformer-600m-multilingual` (MIT, Oct'25) | 22 langs, native code-switch, ~5x faster than Whisper, RNNT+CTC | IndicWhisper — older, slower, no code-switch |
| ASR fallback | `vasista22/whisper-tamil-medium` | robust on noisy/long clips | Whisper-large-v3 — too heavy for SLO |
| Classifier A | `google/muril-large-cased` (LoRA) | strongest native Tamil + transliteration | IndicBERT-v2 alone — weaker on code-mix |
| Classifier B | `FacebookAI/xlm-roberta-large` (LoRA) | strongest code-mixed Tanglish (DravidianLangTech '24-'25) | mBERT — behind XLM-R + MuRIL |
| Fusion | weighted soft-vote ensemble (A,B) | ~0.86 F1 vs ~0.84 single in published Tamil work | single model — leaves F1 on table |
| Explainability | SHAP over ensemble logits | model-agnostic, stable | LIME — less stable attributions |
| Fine-tune | LoRA/PEFT, both classifiers | fits Colab/Kaggle free GPU, swappable per-lang adapters | full fine-tune — no F1 gain at this data scale, needs more VRAM |

**Datasets:** DFND Tamil (IEEE DataPort) + TamilFacts (SPELLL'24, 7,934 samples + 884 min audio
transcripts) + custom-scraped crisis subset (Vishvas News Tamil, Factly, India Today Tamil, Vikatan;
keywords கலவரம்/வெள்ளம்/தீவிரவாதம்/அவசரநிலை). Target 4–6k balanced rows, 70/15/15 split, no leakage.

**Targets:** ensemble macro-F1 > 0.85 on crisis test split · ASR WER < 25% conversational Tamil ·
pipeline p95 < 3s per 60s clip · review queue clears < 60s.

## Free-tier training plan (Colab + Kaggle)
- Kaggle: 30 GPU hrs/week (P100/T4 ×2). Use for the two LoRA fine-tunes (Tasks 14–15) — longer runs.
- Colab free: T4, ~12hr session cap. Use for dataset build (Task 13), quick eval, SHAP dev.
- LoRA keeps both fine-tunes inside free VRAM (load base in 8-bit via bitsandbytes, r=16, batch 8,
  grad-accum 4, fp16). Checkpoint adapters to Google Drive each epoch (session can die — resume from last).
- Push final adapters to HF Hub (free) so the ML service pulls them at runtime; never bake into image.
- Inference at serve time: load base once, attach adapter — fits T4/CPU. No training in prod.

## DSA (locked)
| Component | Structure/Algo | Why | Rejected |
|---|---|---|---|
| Audio queue | Redis-backed Celery (FIFO + priority lanes) | durable, retryable, Flower-monitored | in-memory — lost on crash |
| Map routing | A* + haversine heuristic | admissible+consistent → optimal, goal-biased | Dijkstra — explores more nodes |
| Whitelist | hash set (exact, O(1)) + trie (domain wildcard) | exact match dominates | pure trie — O(k) when O(1) suffices |
| Velocity score | sliding window, Redis sorted set (time-bucketed) | O(log n) range count, auto-expire | full scan — O(n) per check |
| Review queue | max-priority queue: risk×severity×velocity×recency | most-dangerous surfaces first | FIFO — buries urgent flags |
| Dedup | Bloom filter (1% FP) pre-ASR | saves compute on re-forwards; FP = safe re-check | exact set — unbounded memory |
| RBAC | role DAG, memoized traversal | inheritance without duplication | flat ACL — combinatorial blowup |
| Rate limit | token bucket (per user+IP, Redis) | allows legit emergency bursts, caps abuse | leaky bucket — wrong for SOS spikes |

## Tech stack + why split
- **Node+Express** = app API (auth/RBAC/restriction/client). **FastAPI** = ML only. Split because ML
  (heavy, GPU, slow cold-start) must autoscale on different metrics than app API (light, high QPS).
- **React+TS** dashboard (TS — wrong action has real consequences). **PostgreSQL** relational store.
- **Redis** Celery broker + cache + counters. **Cosmos DB** immutable audit. **Celery** async pipeline
  (rejected raw Azure Service Bus: Celery+Redis is simpler, locally runnable, Flower-monitored, enough for 500).

## Risk-scoring formula
```
raw      = P(fake) from ensemble soft-vote
if max_class_prob < 0.60: label=UNVERIFIED → human review, no action
severity = {soft:0.8, moderate:1.0, full:1.3}[crisis_level]
velocity = normalized forwards-in-window (sliding window, 0..1)
risk     = clamp(raw * severity * (1 + 0.3*velocity), 0, 1)
action:  <0.45 LOG · 0.45–0.70 FLAG · 0.70–0.85 SOFT_BLOCK+review · >0.85 HARD_BLOCK+senior trail
SOS / verified-gov → ALWAYS_PASS (skips all above)
```

## Repo layout
```
veersuraksha/
├── CLAUDE.md  CLAUDE_CODE_PROMPT.md  docker-compose.yml  .github/workflows/ci.yml
├── ml-service/   app/{main.py, pipeline/{asr,classify,explain,score,dedup}.py, tasks.py, schemas.py}
│                 training/{scrape_crisis,build_dataset,train_muril,train_xlmr}.py  tests/  Dockerfile
├── app-api/      src/{auth,rbac,restriction,whitelist,ratelimit,routes}/  prisma/schema.prisma  Dockerfile
└── dashboard/    src/components/{ReviewQueue,FlagDetail,CrisisControl}.tsx
```

## Conventions
- Python: ruff+black, type hints mandatory, pytest. TS: eslint+prettier, strict on.
- Every endpoint: Pydantic/zod schema, never raw dicts. Secrets: env only → Azure Key Vault in prod.
- Conventional commits, one task = one PR. Every threshold/model choice lives HERE, not in code.

## Definition of done (MVP)
- [ ] Tamil voice note → transcript + risk + SHAP < 3s p95
- [ ] ensemble macro-F1 > 0.85 on held-out crisis test split
- [ ] review queue live, priority-sorted, clears < 60s
- [ ] SOS bypass + gov whitelist verified by tests
- [ ] 3 crisis levels change restriction behaviour
- [ ] `docker-compose up` runs full stack
- [ ] deployed to Azure Container Apps, CI/CD green
- [ ] second-language readiness proven by config (Telugu adapter stub loads, no code change)

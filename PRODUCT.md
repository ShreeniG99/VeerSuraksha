# Product

## Register

product

## Users

**Primary:** Tamil Nadu SDMA (State Disaster Management Authority) operators working human-review shifts during active crises. Context: dim-lit control room, multiple screens, high cognitive load, time-pressured decisions on flagged content. They glance, they decide, they move on.

**Secondary:** Senior government reviewers who action HARD_BLOCK escalations and require an auditable paper trail. Admins who manage crisis levels and whitelists.

**Not the user:** The general public, journalists, or casual observers. This is an internal government operations tool.

## Product Purpose

VeerSuraksha is a Tamil-language crisis communication platform that gives Indian state governments a middle path between full internet shutdown (which kills emergency services) and open internet (which allows voice-note misinformation to fuel mob violence during floods, riots, and communal violence).

The platform does three things:
1. Detects Tamil-language misinformation in real time using an ensemble ML pipeline (ASR + MuRIL + XLM-R + SHAP)
2. Surfaces flagged content to human operators in a priority-sorted review queue with explainable AI scores
3. Enables tiered internet restriction (SOFT / MODERATE / FULL) controlled by authorized government officials

Success: an operator in Chennai at 11pm during a coastal flood alert can assess, understand, and action a flagged voice note in under 60 seconds, with a full audit trail and zero AI auto-blocks above the safety threshold.

## Brand Personality

**Three words:** Certain. Grounded. Earned.

The tool projects authority without aggression. It is Tamil Nadu government, not Silicon Valley. It does not perform urgency; it absorbs it. An operator under pressure feels held by the system, not overwhelmed by it. Every word, every number, every color earns its place through function.

The cultural specificity is embedded, not performed: Tamil script is text, not decoration; Chennai geography is a real operational map, not a stock illustration.

## Anti-references

- **Signal room / non-human / devoid of warmth.** Cold, clinical, robot-aesthetic interfaces. The operators are humans making high-stakes decisions; the tool must feel like it was built for humans.
- **Palantir / Splunk dark ops.** Cold blue-black surfaces, neon grid lines, "hacker aesthetic." Looks powerful but imported; communicates the wrong authority for a Tamil Nadu government context.
- **Generic SaaS (Linear / Notion / Vercel dashboard clones).** Rounded cards, Inter font, teal accent, startup founder energy. Wrong register entirely.
- **Indian e-gov portals (NIC-era).** Blue-on-white, 2005-era web, dense tables without hierarchy. The failure mode we are replacing, not emulating.
- **News broadcast overlays.** CNN breaking-news tickers, red flashing alerts, urgency theatre. Crisis context is already stressful; the tool must not amplify it.

## Design Principles

1. **Calm carries more authority than urgency.** The crisis is external. The tool is the stillness inside it. Never use visual intensity as a substitute for clarity. Red means HARD_BLOCK, not "look at me."

2. **Every pixel works a shift.** Dense, legible, readable at arm's length in dim ambient light. Nothing decorative. Terse labels. High contrast ratios. The operator does not have time to find things.

3. **Culturally grounded, not culturally performed.** Tamil text, Tamil geography, Indian government context are structural, not ornamental. The tool belongs to the place it operates in.

4. **The human is always visible in the loop.** Visual design reinforces the core safety invariant: AI surfaces and explains, humans decide. The review interface must never look or feel like a rubber-stamp. Human judgment has visual weight.

5. **Trust is earned through predictability.** Operators under stress need consistent spatial memory. The same information is always in the same place. Novel interactions are a liability, not a feature.

## Accessibility & Inclusion

- **High contrast, arm's-length legibility.** Primary operating environment is a dim control room with multiple screens. Text and status indicators must read clearly without squinting or leaning in. WCAG AA minimum as floor, not ceiling.
- **Tamil script parity.** Tamil text at every equivalent size must be as legible as Latin text. Font choices must support the script natively, not fall back to system default.
- **Reduced motion respect.** Operators work long shifts. Animations should be purposeful and suppressible. Nothing loops indefinitely for its own sake.

# Scan cadence (daily + weekly + monthly)

Required cadence (Joseph, Dec 23). Niche-agnostic: style keys are the
callers own vocabulary.

- Daily: competitor scan + own-analytics scan + style-drop detection.
  Catches a same-style drop (e.g. ~1,000 views) the next day, before
  posting six more in that style.
- Weekly: pattern rollup (per-style median views, trailing 7 days).
- Monthly: core review. Recommendations only; never auto-changes
  core rules. A human promotes/rejects testing candidates.

## Drop detection
Latest post vs median of recent same-style posts (personal baseline
fallback). Flags >30% OR >500-view drop by default. On a flag it
creates a TESTING candidate tweak (change exactly one editing
variable); if the next post recovers, that variable is the likely
cause (assessTweakRecovery).

## Config (env, non-secret)
SCAN_DAILY_ENABLED, SCAN_WEEKLY_ENABLED, SCAN_MONTHLY_ENABLED,
SCAN_DROP_PERCENT_THRESHOLD (30), SCAN_DROP_VIEWS_THRESHOLD (500),
SCAN_BASELINE_WINDOW (6), SCAN_MIN_BASELINE_POSTS (2).

## Hooks
server/scanCadence.ts: resolveScanCadenceConfig, getDueScans,
runDueScans(hooks) where hooks supply competitorScan,
ownAnalyticsScan, createTestingCandidate, weeklyPatternRollup,
monthlyCoreReview, recordRun. Router: nicheScan.scanCadence,
evaluateStyleDrop (createCandidate inserts into
testingRuleCandidates), weeklyPatternRollup, monthlyCoreReview.

Tests: npx vitest run server/scanCadence.test.ts

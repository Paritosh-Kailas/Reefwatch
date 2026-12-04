/**
 * Configurable coral cover density classification thresholds.
 * Based on benthic hard coral percent cover:
 *   - Dense    : coralCoverPct >= DENSE_MIN_PCT (default 30%)
 *   - Moderate : MODERATE_MIN_PCT <= coralCoverPct < DENSE_MIN_PCT (default 10% - 29.9%)
 *   - Sparse   : coralCoverPct < MODERATE_MIN_PCT (default < 10%)
 */
function getDensityThresholds() {
  const denseMinPct = Number(process.env.DENSITY_DENSE_MIN_PCT) || 30;
  const moderateMinPct = Number(process.env.DENSITY_MODERATE_MIN_PCT) || 10;
  return { denseMinPct, moderateMinPct };
}

function classifyCoralDensity(coralCoverPct) {
  const { denseMinPct, moderateMinPct } = getDensityThresholds();
  const pct = Number(coralCoverPct) || 0;
  if (pct >= denseMinPct) return 'Dense';
  if (pct >= moderateMinPct) return 'Moderate';
  return 'Sparse';
}

module.exports = { getDensityThresholds, classifyCoralDensity };

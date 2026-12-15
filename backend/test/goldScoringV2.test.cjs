const { test } = require("node:test");
const assert = require("node:assert/strict");
const { calculateGoldScoreV2 } = require("../src/services/goldScoringV2");

function seriesFromDeltas(deltas) {
  const observations = [{ date: "2026-12-15", value: 100 }];
  for (let i = 0; i < deltas.length; i += 1) {
    const value = observations[i].value - deltas[i];
    const date = new Date(Date.UTC(2026, 11, 14 - i)).toISOString().slice(0, 10);
    observations.push({ date, value });
  }
  return { observations, latest: { date: observations[0].date, display: { history: observations.map(item => ({ ...item })) } }, fetchedAt: "2026-12-15T12:00:00.000Z" };
}

function displaySeriesFromDeltas(deltas) {
  const history = [{ date: "2026-12-15", value: 100 }];
  for (let i = 0; i < deltas.length; i += 1) history.push({ date: `2026-${String(11 - Math.floor(i / 30)).padStart(2, "0")}-${String(15 - i % 14).padStart(2, "0")}`, value: history[i].value - deltas[i] });
  return { observations: history.map(item => ({ date: item.date, value: item.value })), latest: { date: history[0].date, display: { history } }, fetchedAt: "2026-12-15T12:00:00.000Z" };
}

const up = () => seriesFromDeltas([8, -2, 2, -1, 1, -3, 3, -2, 0, 2]);
const down = () => seriesFromDeltas([-8, 2, -2, 1, -1, 3, -3, 2, 0, -2]);

test("correlated real-yield, 2Y and dollar readings share one family cap", () => {
  const score = calculateGoldScoreV2({ realYield: down(), twoYearYield: down(), dollar: down() });
  assert.ok(score.families.marketRepricing.score > 4);
  assert.ok(score.families.marketRepricing.score <= 6);
  assert.equal(score.totalScore, score.families.marketRepricing.score);
  assert.equal(score.maxScore, 20);
});

test("flat readings produce neutral evidence and missing inputs add no coverage", () => {
  const score = calculateGoldScoreV2({ realYield: seriesFromDeltas([0, 0, 0, 0, 0]) });
  assert.equal(score.totalScore, 0);
  assert.equal(score.bias, "Neutral");
  assert.equal(score.coverage.availableDrivers, 1);
  const missing = calculateGoldScoreV2({ realYield: { observations: [] } });
  assert.equal(missing.coverage.availableDrivers, 0);
  assert.equal(missing.totalScore, 0);
});

test("opposing macro families are explicitly identified as conflict", () => {
  const score = calculateGoldScoreV2({ realYield: down(), twoYearYield: down(), dollar: down(),
    inflationExpectations: down(), corePce: displaySeriesFromDeltas([-8, 2, -2, 1, -1, 3, -3, 2, 0, -2]),
    ppi: displaySeriesFromDeltas([-8, 2, -2, 1, -1, 3, -3, 2, 0, -2]) });
  assert.equal(score.bias, "High Conflict");
  assert.equal(score.isHighConflict, true);
  assert.ok(score.families.marketRepricing.score > 0);
  assert.ok(score.families.inflation.score < 0);
});

test("driver surprises remain explicitly unavailable without a consensus feed", () => {
  const score = calculateGoldScoreV2({ realYield: down() });
  assert.equal(score.drivers[0].surprise, null);
  assert.equal(score.drivers[0].surpriseStatus, "Consensus forecast unavailable");
  assert.match(score.interpretation, /not a probability/i);
});

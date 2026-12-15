const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parseRows, getCotPositioning, getEtfFlowStatus, GOLD_CONTRACT_CODE } = require("../src/services/cotService");
const { asOfSeries, runMacroBacktest } = require("../src/services/macroBacktestService");

test("CFTC parser filters COMEX gold, orders report dates and derives managed-money net", () => {
  const result = parseRows([
    { cftc_contract_market_code: GOLD_CONTRACT_CODE, report_date_as_yyyy_mm_dd: "2026-12-08T00:00:00.000", open_interest_all: "1000", m_money_positions_long_all: "700", m_money_positions_short_all: "300" },
    { cftc_contract_market_code: GOLD_CONTRACT_CODE, report_date_as_yyyy_mm_dd: "2026-12-01T00:00:00.000", open_interest_all: "900", m_money_positions_long_all: "600", m_money_positions_short_all: "300" },
    { cftc_contract_market_code: "OTHER", report_date_as_yyyy_mm_dd: "2026-12-15", open_interest_all: "100", m_money_positions_long_all: "90", m_money_positions_short_all: "10" },
  ], "2026-12-15T12:00:00.000Z");
  assert.equal(result.latest.netManagedMoney, 400);
  assert.equal(result.latest.netPercentOpenInterest, 40);
  assert.equal(result.weeklyNetChange, 100);
  assert.equal(result.reportAsOfDate, "2026-12-08");
  assert.equal(result.publishedAt, null);
  assert.equal(result.history.length, 2);
});

test("World Gold Council flows are explicitly unavailable without a connected feed", () => {
  const result = getEtfFlowStatus("2026-12-15T12:00:00.000Z");
  assert.equal(result.status, "unavailable");
  assert.equal(result.flowUsd, null);
  assert.match(result.reason, /no flow value is inferred/i);
});

test("CFTC refresh failure preserves the last report and marks it stale", async () => {
  const rows = [{ cftc_contract_market_code: GOLD_CONTRACT_CODE, report_date_as_yyyy_mm_dd: "2026-12-08",
    open_interest_all: "1000", m_money_positions_long_all: "700", m_money_positions_short_all: "300" }];
  const good = await getCotPositioning({ now: () => Date.parse("2026-12-15T12:00:00Z"),
    request: async () => ({ data: rows }) });
  assert.equal(good.latest.netManagedMoney, 400);
  const stale = await getCotPositioning({ now: () => Date.parse("2026-12-16T12:00:00Z"),
    request: async () => { throw new Error("network unavailable"); } });
  assert.equal(stale.status, "stale");
  assert.equal(stale.reportAsOfDate, "2026-12-08");
  assert.match(stale.reason, /last cached report/i);
});

test("as-of series ignores observations and later revisions unavailable at decision time", () => {
  const result = asOfSeries([
    { observationDate: "2026-12-01", availableAt: "2026-12-02T23:59:59Z", value: 2 },
    { observationDate: "2026-12-01", availableAt: "2026-12-10T23:59:59Z", value: 99 },
    { observationDate: "2026-12-08", availableAt: "2026-12-09T23:59:59Z", value: 3 },
  ], "2026-12-05T12:00:00Z");
  assert.deepEqual(result.observations, [{ date: "2026-12-01", value: 2 }]);
});

test("walk-forward score is invariant to a future revision", () => {
  const baseRows = Array.from({ length: 8 }, (_, i) => ({ observationDate: `2026-12-${String(5 - i).padStart(2, "0")}`,
    availableAt: `2026-12-${String(6 - i).padStart(2, "0")}T23:59:59Z`, value: 100 + i * 2 }));
  const seriesByKey = { realYield: baseRows };
  const candles = ["2026-12-14T12:00:00Z", "2026-12-14T13:00:00Z", "2026-12-14T14:00:00Z"].map((time, i) => ({ time, close: 2000 + i }));
  const without = runMacroBacktest({ candles, seriesByKey, horizonBars: 1 });
  const withFutureRevision = runMacroBacktest({ candles, seriesByKey: { realYield: [...baseRows,
    { observationDate: "2026-12-01", availableAt: "2026-12-15T23:59:59Z", value: 99999 }] }, horizonBars: 1 });
  assert.equal(without.results[0].score, withFutureRevision.results[0].score);
  assert.equal(withFutureRevision.results.length, 2);
  assert.match(withFutureRevision.method, /Future bars are used only for forward outcome measurement/);
});

test("duplicate candle timestamps do not duplicate backtest decisions", () => {
  const repeated = [
    { time: "2026-12-14T12:00:00Z", close: 2000 },
    { time: "2026-12-14T12:00:00Z", close: 2000 },
    { time: "2026-12-14T13:00:00Z", close: 2001 },
    { time: "2026-12-14T14:00:00Z", close: 2002 },
  ];
  const report = runMacroBacktest({ candles: repeated, seriesByKey: {}, horizonBars: 1 });
  assert.equal(report.results.length, 2);
  assert.equal(report.metrics.candlesScored, 2);
});

test("empty candle history returns a safe insufficient-data report", () => {
  const report = runMacroBacktest({ candles: [], seriesByKey: {} });
  assert.equal(report.status, "insufficient_data");
  assert.equal(report.results.length, 0);
});

test("Atlas epoch-second candle times are normalized before point-in-time filtering", () => {
  const candles = [
    { time: 1_797_350_400, close: 2000 },
    { time: 1_797_354_000, close: 2001 },
  ];
  const report = runMacroBacktest({ candles, seriesByKey: {}, horizonBars: 1 });
  assert.equal(report.results.length, 1);
  assert.equal(report.results[0].time, new Date(1_797_350_400 * 1000).toISOString());
});

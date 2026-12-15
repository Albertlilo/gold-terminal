const { calculateGoldScoreV2 } = require("./goldScoringV2");
const { calculateGoldScore } = require("./goldScoringService");
const { macroPresentation } = require("./macroPresentation");

const SERIES_KEYS = ["realYield", "twoYearYield", "dollar", "inflationExpectations", "cpi", "corePce", "ppi",
  "adpEmployment", "nonfarmPayrolls", "unemploymentRate", "financialStress", "vix", "highYieldSpread", "policyTargetUpper"];
const SERIES_IDS = { realYield: "DFII10", twoYearYield: "DGS2", dollar: "DTWEXBGS", inflationExpectations: "T10YIE", cpi: "CPIAUCSL",
  corePce: "PCEPILFE", ppi: "PPIACO", adpEmployment: "ADPMNUSNERSA", nonfarmPayrolls: "PAYEMS",
  unemploymentRate: "UNRATE", financialStress: "STLFSI4", vix: "VIXCLS", highYieldSpread: "BAMLH0A0HYM2", policyTargetUpper: "DFEDTARU" };
const sortedRows = new WeakMap();

function candleTimestamp(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value < 1e12 ? value * 1000 : value;
  return Date.parse(value);
}

function orderedAvailableRows(rows) {
  if (!Array.isArray(rows)) return [];
  if (!sortedRows.has(rows)) sortedRows.set(rows, [...rows].sort((a, b) => Date.parse(a.availableAt) - Date.parse(b.availableAt)));
  return sortedRows.get(rows);
}

function asOfSeries(rows, decisionTime) {
  const asOf = Date.parse(decisionTime);
  const ordered = orderedAvailableRows(rows);
  let low = 0, high = ordered.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (Date.parse(ordered[mid].availableAt) <= asOf) low = mid + 1;
    else high = mid;
  }
  const selected = new Map();
  for (let index = low - 1; index >= 0 && selected.size < 40; index -= 1) {
    const row = ordered[index];
    const availableAt = Date.parse(row.availableAt);
    if (!Number.isFinite(availableAt) || !Number.isFinite(Number(row.value))) continue;
    const key = row.observationDate || row.date;
    if (!key) continue;
    const existing = selected.get(key);
    if (!existing || Date.parse(existing.availableAt) < availableAt) selected.set(key, { date: key, value: Number(row.value), availableAt: row.availableAt,
      displayValue: Number.isFinite(Number(row.displayValue)) ? Number(row.displayValue) : null });
  }
  const history = [...selected.values()].sort((a, b) => b.date.localeCompare(a.date));
  return { observations: history.map(({ date, value }) => ({ date, value })),
    latest: history[0] ? { date: history[0].date, display: { history: history.map(({ date, displayValue, value }) => ({ date, value: displayValue ?? value })) } } : null };
}

function returnMetrics(observations) {
  const active = observations.filter(item => item.bias === "Bullish" || item.bias === "Bearish");
  const aligned = active.filter(item => item.bias === "Bullish" ? item.netForwardChange > 0 : item.netForwardChange < 0);
  let equity = 0;
  let peak = 0;
  let maxDrawdown = 0;
  for (const item of active) {
    const direction = item.bias === "Bullish" ? 1 : -1;
    equity += direction * item.netForwardChange;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, peak - equity);
  }
  return { candlesScored: observations.length, activeSignals: active.length,
    neutralOrConflict: observations.length - active.length,
    directionalAgreementPct: active.length ? Math.round(aligned.length / active.length * 10000) / 100 : null,
    meanNetForwardChange: active.length ? active.reduce((sum, item) => sum + (item.bias === "Bullish" ? item.netForwardChange : -item.netForwardChange), 0) / active.length : null,
    maxDrawdown, costs: "Spread, commission and slippage are subtracted in price units before metrics." };
}

function runMacroBacktest({ candles, seriesByKey, horizonBars = 12, spread = 0, commission = 0, slippage = 0 } = {}) {
  if (!Array.isArray(candles) || !candles.length) return { modelVersion: "gold-macro-v2.1", status: "insufficient_data", results: [], metrics: returnMetrics([]) };
  const uniqueCandles = new Map();
  for (const candle of candles) {
    const timestamp = candleTimestamp(candle.time);
    if (Number.isFinite(candle.close) && Number.isFinite(timestamp)) uniqueCandles.set(timestamp, { ...candle, time: timestamp });
  }
  const ordered = [...uniqueCandles.values()].sort((a, b) => a.time - b.time);
  const costs = Math.max(0, spread) + Math.max(0, commission) + 2 * Math.max(0, slippage);
  const results = [];
  for (let i = 0; i + horizonBars < ordered.length; i += 1) {
    const candle = ordered[i];
    const input = Object.fromEntries(SERIES_KEYS.map(key => {
      const candleTime = new Date(candle.time).toISOString();
      const series = asOfSeries(seriesByKey?.[key], candleTime);
      if (series.latest) {
        const display = macroPresentation(SERIES_IDS[key], series.observations, null);
        series.latest.display = { ...series.latest.display, ...(display ?? {}), history: display?.history ?? series.latest.display.history };
      }
      return [key, series];
    }));
    const score = calculateGoldScoreV2(input);
    const legacy = calculateGoldScore(Object.fromEntries(SERIES_KEYS.filter(key => !["policyTargetUpper", "unemploymentRate"].includes(key)).map(key => {
      const observations = input[key]?.observations ?? [];
      return [key, { change: observations.length > 1 ? observations[0].value - observations[1].value : 0 }];
    })));
    const netForwardChange = ordered[i + horizonBars].close - candle.close - costs;
    results.push({ time: new Date(candle.time).toISOString(), modelVersion: score.modelVersion, score: score.totalScore,
      bias: score.bias, legacyScore: legacy.totalScore, legacyBias: legacy.bias, netForwardChange, coverage: score.coverage });
  }
  return { modelVersion: "gold-macro-v2.1", status: results.length ? "completed" : "insufficient_data",
    method: "Chronological walk-forward. Each input is filtered to the latest vintage available by the candle timestamp. Future bars are used only for forward outcome measurement.",
    horizonBars, results, metrics: returnMetrics(results), baseline: returnMetrics(results.map(item => ({ ...item, bias: item.legacyBias }))) };
}

module.exports = { runMacroBacktest, asOfSeries, returnMetrics, candleTimestamp };

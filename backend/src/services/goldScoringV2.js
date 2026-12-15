const MODEL_VERSION = "gold-macro-v2.1";

const FAMILIES = [
  { key: "marketRepricing", label: "Market repricing", max: 6, drivers: [
    ["realYield", "10Y real yield", "inverse", "realYield"],
    ["twoYearYield", "2Y Treasury yield", "inverse", "twoYearYield"],
    ["dollar", "Broad US dollar", "inverse", "dollar"],
  ] },
  { key: "inflation", label: "Inflation conditions", max: 4, drivers: [
    ["inflationExpectations", "10Y inflation expectations", "up", "inflationExpectations"],
    ["cpi", "CPI annual inflation momentum", "up", "cpi"],
    ["corePce", "Core PCE annual inflation momentum", "up", "corePce"],
    ["ppi", "PPI annual inflation momentum", "up", "ppi"],
  ] },
  { key: "labourGrowth", label: "Labour market", max: 4, drivers: [
    ["adpEmployment", "ADP private employment momentum", "inverse", "adpEmployment"],
    ["nonfarmPayrolls", "NFP employment momentum", "inverse", "nonfarmPayrolls"],
    ["unemployment", "Unemployment rate change", "up", "unemploymentRate"],
  ] },
  { key: "financialRisk", label: "Financial risk", max: 3, drivers: [
    ["financialStress", "Financial stress", "up", "financialStress"],
    ["vix", "Market volatility", "up", "vix"],
    ["highYieldSpread", "High-yield credit spread", "up", "highYieldSpread"],
  ] },
  { key: "policySetting", label: "Policy setting", max: 3, drivers: [
    ["policyRate", "Fed target range movement", "inverse", "policyRate"],
  ] },
];

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const round = value => Math.round(value * 100) / 100;

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function getCurrentChange(series, valueSelector = point => point.value) {
  const observations = Array.isArray(series?.observations) ? series.observations : [];
  const pairs = [];
  for (let i = 0; i < Math.min(observations.length - 1, 18); i += 1) {
    const current = valueSelector(observations[i], i);
    const previous = valueSelector(observations[i + 1], i + 1);
    if (Number.isFinite(current) && Number.isFinite(previous)) pairs.push(current - previous);
  }
  if (!pairs.length) return null;
  return { current: pairs[0], history: pairs.slice(1), currentObservation: observations[0], previousObservation: observations[1] };
}

function normalizedChange(series, direction, valueSelector) {
  const sample = getCurrentChange(series, valueSelector);
  if (!sample) return { normalized: 0, available: false, change: null };
  const centre = median(sample.history);
  const mad = median(sample.history.map(value => Math.abs(value - centre)));
  const scale = 1.4826 * mad;
  // A flat/short history gives no evidence. It is never converted into a full point.
  const z = scale > 1e-12 ? (sample.current - centre) / scale : 0;
  const signed = direction === "inverse" ? -z : z;
  return {
    normalized: round(clamp(Math.tanh(signed / 2), -1, 1)),
    available: sample.history.length >= 4 && (scale > 1e-12 || sample.current === 0),
    change: sample.current,
    currentObservation: sample.currentObservation,
    previousObservation: sample.previousObservation,
  };
}

function displayedRateChange(series, direction) {
  const points = Array.isArray(series?.latest?.display?.history) ? series.latest.display.history : [];
  if (points.length < 6) return { normalized: 0, available: false, change: null };
  const changes = points.slice(0, 18).map((point, index) => {
    const previous = points[index + 1];
    return Number.isFinite(point?.value) && Number.isFinite(previous?.value)
      ? point.value - previous.value : null;
  }).filter(Number.isFinite);
  if (changes.length < 5) return { normalized: 0, available: false, change: null };
  const centre = median(changes.slice(1));
  const scale = 1.4826 * median(changes.slice(1).map(value => Math.abs(value - centre)));
  const z = scale > 1e-12 ? (changes[0] - centre) / scale : 0;
  return { normalized: round(clamp(Math.tanh((direction === "inverse" ? -z : z) / 2), -1, 1)),
    available: scale > 1e-12 || (changes.length >= 5 && changes[0] === 0), change: changes[0],
    currentObservation: points[0], previousObservation: points[1] };
}

function calculateGoldScoreV2(input = {}) {
  const mapped = {
    realYield: normalizedChange(input.realYield, "inverse"),
    twoYearYield: normalizedChange(input.twoYearYield, "inverse"),
    dollar: normalizedChange(input.dollar, "inverse"),
    inflationExpectations: normalizedChange(input.inflationExpectations, "up"),
    cpi: displayedRateChange(input.cpi, "up"),
    corePce: displayedRateChange(input.corePce, "up"),
    ppi: displayedRateChange(input.ppi, "up"),
    // macroPresentation.history already contains the derived monthly job
    // changes for PAYEMS and ADP, so momentum compares consecutive releases.
    adpEmployment: displayedRateChange(input.adpEmployment, "inverse"),
    nonfarmPayrolls: displayedRateChange(input.nonfarmPayrolls, "inverse"),
    unemployment: displayedRateChange(input.unemploymentRate, "up"),
    financialStress: normalizedChange(input.financialStress, "up"),
    vix: normalizedChange(input.vix, "up"),
    highYieldSpread: normalizedChange(input.highYieldSpread, "up"),
    policyRate: normalizedChange(input.policyTargetUpper, "inverse"),
  };
  // Employment series' displayed value is monthly change. Higher values mean
  // stronger additions, which can support USD and weigh on gold, conditionally.
  for (const key of ["adpEmployment", "nonfarmPayrolls"]) {
    const sample = input[key]?.observations;
    if (!Array.isArray(sample) || sample.length < 6) mapped[key] = { normalized: 0, available: false, change: null };
  }

  const scores = {};
  const drivers = [];
  const families = {};
  for (const family of FAMILIES) {
    const eligible = family.drivers.map(([key, label, _direction, seriesKey]) => ({ key, label, ...mapped[key], series: input[seriesKey] }))
      .filter(item => item.available);
    const meanSignal = eligible.length ? eligible.reduce((sum, item) => sum + item.normalized, 0) / eligible.length : 0;
    const familyScore = round(meanSignal * family.max);
    families[family.key] = { label: family.label, score: familyScore, maxScore: family.max,
      coverage: eligible.length, inputCount: family.drivers.length,
      state: !eligible.length ? "Unavailable" : familyScore >= 0.6 ? "Gold-supportive" : familyScore <= -0.6 ? "Gold-restrictive" : "Neutral" };
    const contributionScale = eligible.length ? family.max / eligible.length : 0;
    for (const item of family.drivers.map(([key, label, _direction, seriesKey = key]) => ({ key, label, ...mapped[key], series: input[seriesKey] }))) {
      const points = item.available ? round(item.normalized * contributionScale) : 0;
      scores[item.key] = points;
      if (item.available) drivers.push({ indicator: item.label, impact: points > 0 ? "Bullish" : points < 0 ? "Bearish" : "Neutral", points,
        family: family.key, rawChange: item.change, observationDate: item.currentObservation?.date ?? null,
        previousDate: item.previousObservation?.date ?? null, source: item.series?.latest?.display?.seriesId ? `FRED ${item.series.latest.display.seriesId}` : "FRED",
        sourceCheckedAt: item.series?.fetchedAt ?? null, stale: Boolean(item.series?.stale), surprise: null, surpriseStatus: "Consensus forecast unavailable" });
    }
  }
  const maxScore = FAMILIES.reduce((sum, family) => sum + family.max, 0);
  const totalScore = round(Object.values(families).reduce((sum, family) => sum + family.score, 0));
  const coverage = Object.values(families).reduce((sum, family) => sum + family.coverage, 0);
  const active = Object.values(families).filter(family => family.coverage && Math.abs(family.score) >= 0.6);
  const bulls = active.filter(family => family.score > 0).length;
  const bears = active.filter(family => family.score < 0).length;
  const isHighConflict = bulls > 0 && bears > 0 && Math.min(bulls, bears) >= 1 && Math.abs(totalScore) <= maxScore * 0.15;
  const neutral = Math.abs(totalScore) < maxScore * 0.2;
  const bias = isHighConflict ? "High Conflict" : neutral ? "Neutral" : totalScore > 0 ? "Bullish" : "Bearish";
  const lean = isHighConflict ? "Conflicting Macro Forces" : neutral ? "No Clear Macro Lean" : Math.abs(totalScore) < maxScore * 0.4 ? `${totalScore > 0 ? "Bullish" : "Bearish"} Lean` : bias;
  const bullishPoints = round(Object.values(scores).filter(value => value > 0).reduce((a, b) => a + b, 0));
  const bearishPoints = Math.abs(round(Object.values(scores).filter(value => value < 0).reduce((a, b) => a + b, 0)));
  return { modelVersion: MODEL_VERSION, totalScore, bullishPoints, bearishPoints, maxScore, bias, lean,
    confidence: Math.round(Math.abs(totalScore) / maxScore * 100), directionalConfidence: Math.round(Math.abs(totalScore) / maxScore * 100),
    activityLevel: Math.round(active.length / FAMILIES.length * 100), activePoints: round(bullishPoints + bearishPoints),
    isHighConflict, scores, drivers: drivers.sort((a, b) => Math.abs(b.points) - Math.abs(a.points)), families,
    coverage: { availableDrivers: coverage, totalDrivers: FAMILIES.reduce((sum, family) => sum + family.drivers.length, 0) },
    interpretation: "Bounded macro-conditions index. Directional strength is not a probability of trade success. Economic surprises are unavailable without a verified consensus feed." };
}

module.exports = { MODEL_VERSION, FAMILIES, calculateGoldScoreV2, normalizedChange, getCurrentChange };

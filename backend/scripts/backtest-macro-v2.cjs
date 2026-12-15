require("dotenv").config();
const axios = require("axios");
const { MongoClient } = require("mongodb");
const { runMacroBacktest } = require("../src/services/macroBacktestService");

const FRED_BASE = "https://api.stlouisfed.org/fred/series/observations";
const FRED_SERIES = {
  realYield: "DFII10", twoYearYield: "DGS2", dollar: "DTWEXBGS", inflationExpectations: "T10YIE",
  cpi: "CPIAUCSL", corePce: "PCEPILFE", ppi: "PPIACO", adpEmployment: "ADPMNUSNERSA",
  nonfarmPayrolls: "PAYEMS", unemploymentRate: "UNRATE", financialStress: "STLFSI4", vix: "VIXCLS",
  highYieldSpread: "BAMLH0A0HYM2", policyTargetUpper: "DFEDTARU",
};

function parseArgs(argv) {
  const result = { interval: "1h", start: "2026-06-01", historyStart: "2010-01-01", horizonBars: 12 };
  for (let index = 0; index < argv.length; index += 1) {
    const [key, inline] = argv[index].split("=", 2);
    if (!key.startsWith("--")) continue;
    const value = inline ?? argv[++index];
    const name = key.slice(2);
    if (name in result) result[name] = name === "horizonBars" ? Number(value) : value;
    else if (["spread", "commission", "slippage"].includes(name)) result[name] = Number(value);
    else throw new Error(`Unknown option ${key}`);
  }
  for (const name of ["spread", "commission", "slippage"]) {
    if (!Number.isFinite(result[name]) || result[name] < 0) throw new Error(`Pass an explicit non-negative --${name} cost in XAUUSD price units.`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result.start) || !/^\d{4}-\d{2}-\d{2}$/.test(result.historyStart)
    || result.historyStart > result.start || !["5min", "1h", "1day"].includes(result.interval)
    || !Number.isInteger(result.horizonBars) || result.horizonBars < 1) throw new Error("Invalid start, interval, or horizonBars.");
  return result;
}

async function fetchInitialReleaseSeries(seriesId, apiKey, start) {
  const response = await axios.get(FRED_BASE, { timeout: 20000, params: {
    series_id: seriesId, api_key: apiKey, file_type: "json", output_type: 4,
    observation_start: start, sort_order: "asc", limit: 100000,
  } });
  return (response.data?.observations ?? []).filter(row => row.value !== "." && Number.isFinite(Number(row.value)))
    .map(row => ({ observationDate: row.date,
      // FRED/ALFRED gives the vintage date, not a verified time of day here.
      // Make each observation usable only after that UTC date closes.
      availableAt: `${row.realtime_start}T23:59:59.999Z`, value: Number(row.value),
    }));
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!process.env.FRED_API_KEY || !process.env.MONGODB_URI) throw new Error("FRED_API_KEY and MONGODB_URI must be configured in the backend environment.");
  const client = new MongoClient(process.env.MONGODB_URI, { maxPoolSize: 2, serverSelectionTimeoutMS: 8000, readPreference: "secondaryPreferred" });
  try {
    await client.connect();
    const db = client.db(process.env.MONGODB_DATABASE || "gold_terminal");
    const startEpochSeconds = Date.parse(`${options.start}T00:00:00.000Z`) / 1000;
    const storedCandles = await db.collection("candles").find({ symbol: "XAU/USD", interval: options.interval,
      time: { $gte: startEpochSeconds } }, { projection: { _id: 0, time: 1, close: 1 }, maxTimeMS: 30000 })
      .sort({ time: 1 }).toArray();
    const candles = storedCandles.map(candle => ({ ...candle, time: new Date(Number(candle.time) * 1000).toISOString() }));
    if (!candles.length) throw new Error(`No stored XAU/USD ${options.interval} candles found since ${options.start}.`);
    const seriesByKey = {};
    for (const [key, seriesId] of Object.entries(FRED_SERIES)) {
      seriesByKey[key] = await fetchInitialReleaseSeries(seriesId, process.env.FRED_API_KEY, options.historyStart);
    }
    const report = runMacroBacktest({ candles, seriesByKey, horizonBars: options.horizonBars,
      spread: options.spread, commission: options.commission, slippage: options.slippage });
    const { results, ...summary } = report;
    console.log(JSON.stringify({ interval: options.interval, start: options.start, macroHistoryStart: options.historyStart, candles: candles.length,
      fredVintage: "FRED output_type=4 initial releases; available at UTC vintage-date end (conservative)",
      costsPriceUnits: { spread: options.spread, commission: options.commission, slippagePerSide: options.slippage },
      resultCount: results.length, ...summary }, null, 2));
  } finally {
    await client.close();
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });

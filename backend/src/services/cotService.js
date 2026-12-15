const axios = require("axios");

const URL = "https://publicreporting.cftc.gov/resource/72hh-3qpy.json";
const GOLD_CONTRACT_CODE = "088691";
const CACHE_MS = 6 * 60 * 60 * 1000;
let cached;
let cachedAt = 0;
let pending;

function parseRows(rows, checkedAt = new Date().toISOString()) {
  const unique = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row?.cftc_contract_market_code !== GOLD_CONTRACT_CODE) continue;
    const reportDate = String(row.report_date_as_yyyy_mm_dd ?? "").slice(0, 10);
    const long = Number(row.m_money_positions_long_all);
    const short = Number(row.m_money_positions_short_all);
    const openInterest = Number(row.open_interest_all);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate) || ![long, short, openInterest].every(Number.isFinite) || openInterest <= 0) continue;
    unique.set(reportDate, { reportDate, netManagedMoney: long - short, longManagedMoney: long,
      shortManagedMoney: short, openInterest, netPercentOpenInterest: (long - short) / openInterest * 100 });
  }
  const history = [...unique.values()].sort((a, b) => b.reportDate.localeCompare(a.reportDate));
  if (!history.length) return { status: "unavailable", source: "CFTC COT · Disaggregated Futures Only",
    sourceUrl: "https://publicreporting.cftc.gov/Commitments-of-Traders/Disaggregated-Futures-Only/72hh-3qpy",
    checkedAt, reason: "No valid COMEX gold rows were returned." };
  const latest = history[0];
  const previous = history[1] ?? null;
  const ageDays = Math.max(0, (Date.parse(checkedAt) - Date.parse(`${latest.reportDate}T00:00:00Z`)) / 86400000);
  return { status: ageDays <= 14 ? "current" : "stale", reportType: "Disaggregated Futures Only",
    market: "COMEX Gold", contractCode: GOLD_CONTRACT_CODE, category: "Managed Money",
    latest, previous, weeklyNetChange: previous ? latest.netManagedMoney - previous.netManagedMoney : null,
    reportAsOfDate: latest.reportDate, publishedAt: null, publicationTime: "Not supplied by dataset",
    checkedAt, ageDays: Math.floor(ageDays), freshness: ageDays <= 14 ? "Latest report available from CFTC" : "CFTC report is older than 14 days",
    source: "CFTC Commitments of Traders", sourceUrl: "https://publicreporting.cftc.gov/Commitments-of-Traders/Disaggregated-Futures-Only/72hh-3qpy",
    history: history.slice(0, 52), interpretation: "Weekly futures positioning context. The report date is the Tuesday position snapshot, not its publication timestamp. Net positions do not indicate future price direction." };
}

async function getCotPositioning({ request = axios.get, now = Date.now } = {}) {
  if (cached && now() - cachedAt < CACHE_MS) return cached;
  if (pending) return pending;
  pending = (async () => {
    const checkedAt = new Date(now()).toISOString();
    const response = await request(URL, { timeout: 3500, headers: { "User-Agent": "TrendlineInsight/2.1 (public CFTC COT data)" }, params: {
      "$select": "report_date_as_yyyy_mm_dd,cftc_contract_market_code,open_interest_all,m_money_positions_long_all,m_money_positions_short_all",
      "$where": `cftc_contract_market_code='${GOLD_CONTRACT_CODE}'`,
      "$order": "report_date_as_yyyy_mm_dd DESC", "$limit": 60,
    } });
    const data = parseRows(response.data, checkedAt);
    if (data.status === "unavailable") throw new Error(data.reason);
    cached = data;
    cachedAt = now();
    return data;
  })().catch(() => cached ? ({ ...cached, status: "stale", stale: true,
    checkedAt: new Date(now()).toISOString(), freshness: "Refresh failed; showing the last successful CFTC report",
    reason: "The CFTC refresh failed. This is the last cached report, not a new observation." }) : ({
    status: "unavailable", source: "CFTC COT · Disaggregated Futures Only",
    sourceUrl: "https://publicreporting.cftc.gov/Commitments-of-Traders/Disaggregated-Futures-Only/72hh-3qpy",
    checkedAt: new Date(now()).toISOString(), reason: "CFTC positioning could not be refreshed." }))
    .finally(() => { pending = null; });
  return pending;
}

function getEtfFlowStatus(checkedAt = new Date().toISOString()) {
  return { status: "unavailable", source: "World Gold Council · Gold ETF flows",
    sourceUrl: "https://www.gold.org/goldhub/data/gold-etfs-holdings-and-flows", checkedAt,
    observationDate: null, flowUsd: null, flowTonnes: null,
    reason: "WGC publishes weekly updates and downloadable monthly workbooks, but this application has no stable machine-readable feed connected. No flow value is inferred." };
}

module.exports = { getCotPositioning, parseRows, getEtfFlowStatus, GOLD_CONTRACT_CODE, COT_URL: URL };

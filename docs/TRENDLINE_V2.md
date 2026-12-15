# Trendline Insights V2 implementation specification

**Status:** V2 implementation on a review branch. Methodology remains provisional pending research review and a successful point-in-time historical comparison.
**Branch:** `trendline-insights-v2`  
**Production:** Unchanged. No deployment or merge performed.

## Purpose

Improve the transparency and reliability of Gold Terminal's macro context while retaining its technical analysis as an independent view. V2 must reduce overstatement, make unavailable or stale inputs visible, and be testable on information that was actually available at each historical decision time. Scores describe model conditions. They are not trade-success probabilities.

## Repository audit

### Current architecture

- Node.js 22 / Express backend, React/Vite frontend, MongoDB Atlas.
- `backend/src/services/dashboardService.js` obtains FRED series, calls `calculateGoldScore`, builds the `/api/fred/dashboard` payload, and keeps the dashboard contract.
- `backend/src/services/goldScoringService.js` adds fixed signed weights for 11 drivers. The weights total 20. It classifies totals at ±5 and separately labels high conflict when the net is small but activity is high.
- `backend/src/controllers/fredController.js` also contains a separate `/api/fred/gold-score` calculation. It has a different input shape and momentum calculation from the dashboard calculation. These paths should be reconciled behind one service before V2 results are exposed.
- `backend/src/services/fredService.js`, `fredRequestCache.js`, and `macroPresentation.js` retrieve, cache, transform, and present FRED observations. Cache is per Node process with request coalescing, a 10-minute fresh TTL, and stale fallback up to 72 hours. Displayed observations include period, checked time, and explicit unavailable official-release time.
- `backend/src/services/candleStore.js` stores XAU/USD candles with a unique `{symbol, interval, time}` index, technical signal audit records, and a latest macro dashboard snapshot. The snapshot is not a historical score series. FRED observations and point-in-time macro score history are not durably stored here.
- Technical signal calculations and technical signal audit are separate from the macro scorer. Keep this boundary.
- `backend/frontend/src/components/GoldScorePanel.jsx`, `GoldScorePage.jsx`, and `MacroPage.jsx` render the score and its indicator detail in the existing dark responsive interface.
- No CFTC COT or gold ETF flow integration exists in the inspected backend. No economic-calendar provider is configured. Do not add a paid dependency until the research review establishes a necessary data gap and provider requirements.

### Why current readings can look exaggerated

The current scorer turns any non-zero change into the full configured weight. It does not normalize for the indicator's unit, typical volatility, observation frequency, or economic surprise. Several correlated inputs can therefore each contribute their full weight at once. Employment inputs use observed changes rather than a verified consensus surprise, and a strong/weak reading is not equivalent to the market's reaction. The 10Y real yield, 2Y yield, broad dollar, inflation measures, stress and volatility can also move together. The current score can add these as independent evidence even when they describe overlapping conditions.

The second `/gold-score` path increases the risk of inconsistent semantics and output. Unify computation before adding a new scoring contract. Keep the existing dashboard API response fields during migration.

## Proposed V2 model

### Separate views

1. **Macro conditions** will summarize economic data, monetary policy settings, and market repricing as separately visible macro subgroups.
2. **Technical state** will continue to come from the existing 5M, 1H, and Daily technical engine. It will never change the macro score.
3. **Institutional positioning** will report COT and ETF-flow evidence independently, with publication lag, observation date, and freshness. It will not be silently folded into macro or technical points.

Any combined overview must show these three views side by side, explain agreement or disagreement, and avoid presenting their combination as a validated probability.

### Macro scoring proposal for research review

- Replace sign-only full-weight assignments with bounded, normalized evidence. Prefer verified release surprises (actual versus contemporaneous consensus) where both are available. Where no forecast exists, use a documented change or trend measure normalized against a historical distribution and label it as momentum, not surprise.
- Aggregate related variables into factor families before calculating a net macro score. Candidate families are **policy/repricing** (target-rate decisions versus Treasury repricing), **real rates**, **USD**, **inflation**, **labour/growth**, and **financial risk/liquidity**. Correlated observations inside a family share a capped contribution rather than accumulating the full independent maximum. The research consultant should review membership, direction, horizons, and caps.
- Keep policy settings separate from market pricing. Fed target bounds and the effective rate describe administered/transaction rates. Treasury yields and futures-implied expectations describe market repricing. A target rate that has not changed must not hide a changing expected path, and a yield move must not be described as a policy decision.
- Provide a neutral band based on validation and an explicit conflict state when independently weighted families materially oppose each other. Missing inputs reduce coverage, not become zero evidence or invented data. Expose coverage and any unavailable factor.
- Track the measurement horizon for every factor. Do not mix daily market changes and monthly releases as if they share a clock. A macro observation is usable only after its public availability timestamp.
- Keep weights, normalization lookback, missing-data treatment, neutral thresholds, and factor membership in versioned configuration with a model version. Do not settle final numeric weights until comparative backtests and consultant review are complete.

### Data, freshness, and provenance

- Continue using FRED through the existing backend and environment-held key. Preserve the shared request cache and stale fallback, but expose per-input observation date, source-check time, freshness class, source URL, and units in API/UI metadata.
- Preserve both original observation values and derived fields. Clearly label period-over-period, year-over-year, change, surprise, and revision as separate calculations.
- Do not call a source-check time or FRED metadata update time an official release time. Use an event calendar only after selecting a documented provider. Until then, forecast, scheduled release time, and official release time stay unavailable.
- Use FRED/ALFRED real-time or vintage information for historical macro replay where available, so revisions are not applied before their publication. If vintages cannot be obtained for a series, mark that backtest period as revised/current-vintage data and exclude it from strict point-in-time performance claims.
- Store source, fetched-at, observation period, and vintage/availability metadata with any persisted score snapshot. Keep existing candle documents and indexes unchanged.

### COT and gold ETF flows

- Candidate COT source: official CFTC Commitments of Traders reports for COMEX gold futures. Record report type, contract, category, as-of date, publication date, net position, open interest, and derived changes. Weekly COT is delayed positioning context, not a live entry trigger.
- Candidate ETF evidence: use a source with auditable daily/weekly holdings or net-flow data for a defined set of physically backed gold ETFs. Record fund universe, units, date, methodology, source, and revisions. Holdings changes and fund flows must not be conflated with gold demand across the entire market.
- The source/provider, licensing, update cadence, revision policy, and reliability thresholds remain open. Prefer official/free machine-readable data where service reliability is acceptable. No credentials or paid provider have been selected or added.
- Until reliable data is configured and validated, display positioning as unavailable. Do not substitute price, volume, or fabricated estimates.

## Architecture and compatibility decisions

1. Keep the current FRED retrieval and dashboard endpoint. Add a pure versioned scoring module with explicit normalized factor inputs and metadata rather than embedding new formulas in the controller.
2. Make `dashboardService.js` the single source of macro score construction. Update the legacy `/gold-score` route to return the same canonical result or a compatibility projection from that result.
3. Preserve current field names while adding versioned breakdowns and metadata. Do not remove existing indicators or alter `/dashboard` response fields until frontend compatibility tests cover the transition.
4. Keep technical calculations, alert rules, and MongoDB candle history untouched. Technical, macro, and positioning outputs remain distinct in stored and displayed structures.
5. Start with in-process caching and existing Atlas persistence. Persisting point-in-time macro snapshots is a later implementation step requiring schema, retention, and idempotency tests. Avoid new services until measured requirements justify them.
6. Keep the dark dashboard design. Add compact group summaries with expandable driver details, explicit source/freshness badges, and separate cards for macro, technical, and positioning. The exact UI change follows validated API fields.

## Backtesting and validation plan

### Point-in-time rules

- Sort data chronologically and evaluate each decision using only data available at that timestamp.
- A monthly/weekly release becomes visible only at a verified publication time. If only the publication date is known, use a conservative availability convention documented in the run metadata. Do not use future closes, later revisions, or a forecast updated after the release.
- COT uses its report publication time, not the Tuesday position date. ETF observations use their provider publication/availability time.
- Freeze the factor configuration and model version for each run. Split chronological data into development, validation, and untouched out-of-sample periods. Avoid random shuffling.
- Report score stability, neutral/conflict frequency, directional agreement with defined forward horizons, coverage, and calibration diagnostics only if sufficient point-in-time labels exist. If converting score states to simulated trades, state entry/exit rules and include spread, commission, slippage, and unfilled/missing data assumptions.
- Do not claim a better model from one period or present historical directional agreement as a win probability.

### Comparison

Run the existing scorer and candidate V2 scorer on identical periods and available inputs. Document score distributions, signal frequency, conflict rate, missing-data coverage, and performance metrics. Keep the current scorer as the baseline until review accepts a reproducible improvement. Current latest-vintage FRED observations alone are insufficient for a fully unbiased macro backtest.

### Focused automated coverage to add during implementation

- Correlated inputs within one family cannot exceed that family's configured cap.
- Opposing macro families produce neutral/conflict behavior according to fixed, tested thresholds.
- Missing, stale, invalid, or unverified inputs do not receive fabricated points.
- Surprise calculations use forecast vintages known before release and handle revisions explicitly.
- COT report date and publication date are distinguished.
- ETF holdings, flows, and unavailable provider responses are distinguished.
- Policy target changes and market repricing remain separate components.
- Legacy dashboard and `/gold-score` responses remain compatible.
- Macro score changes do not affect technical signals, and technical changes do not affect macro score.
- Chronological backtest tests prove future observations/revisions cannot alter earlier scores.

## Unresolved research questions

1. Which factor families, measurement horizons, and normalization method best represent gold macro conditions without double-counting?
2. Which forecast source has acceptable coverage, historical vintages, licensing, reliability, and cost? FRED does not supply a complete consensus calendar.
3. Which official CFTC report type and trader categories are most useful for the intended positioning view?
4. Which gold ETF universe and flow/holdings source can be maintained with transparent methodology and revisions?
5. What history is available in Atlas for each candle interval, and can independent point-in-time macro vintages be recovered for the same period?
6. Which out-of-sample periods and forward horizons are meaningful, including regimes with major policy changes?
7. What display thresholds are understandable without implying probability or a trade instruction?

These are for the macroeconomic research/methodology conversation to review before implementation fixes numeric thresholds or adds providers.

## Implemented decisions and validation

- The new scoring service uses five bounded families, robust median/MAD normalization of recent changes, a neutral band, a conflict label, and explicit coverage. Correlated inputs share a family cap. It is versioned `gold-macro-v2.1` with a maximum display scale of 20.
- `/api/fred/dashboard` and `/api/fred/gold-score` now use the same macro scorer. The legacy scorer remains available for historical baseline comparison and compatibility.
- CPI is added to the FRED-backed dashboard. CPI, Core PCE, and PPI show monthly and annual readings with previous readings. Employment scoring uses displayed monthly employment changes and change in their pace.
- CFTC COMEX gold Managed Money net contracts, percent of open interest, weekly change, report date, source, and freshness are integrated as separate positioning context. The Tuesday report date is not described as a publication time.
- World Gold Council ETF flows are linked and shown as unavailable because the audit found downloadable publications but no stable machine-readable feed connected to this service. No flow value is inferred.
- Technical analysis remains independent and links to its existing page. The technical engine does not expose a validated comparable numeric score. V2 leaves it unavailable rather than mapping WAIT/WATCH/CONFIRMED into an invented number. COT and ETF positioning also have no combined directional score until reviewed and validated.
- Consensus forecasts, release calendar, surprise calculations, official release times, and current-vintage revision amounts remain unavailable in the live UI. They are identified as unavailable. The live FRED path does not retrieve ALFRED vintage comparisons for each dashboard card.
- Added read-only `backend/scripts/backtest-macro-v2.cjs` and `npm run backtest:macro-v2`. It reads stored XAU/USD candles using their Atlas Unix-second timestamps, loads FRED initial-release observations (`output_type=4`) from a separate historical start (2010 by default), uses a conservative end-of-vintage-date UTC availability convention, compares V2 with the legacy scorer, and requires explicitly supplied costs in XAU/USD price units. Its output is a directional/forward-price diagnostic, not a trade strategy, trade return, or win probability.
- A runner attempt used zero costs and stopped before reading candles because the configured Atlas SRV hostname returned `querySrv ETIMEOUT`. No database write was attempted, and no historical comparison metrics were produced. Zero costs are an optimistic diagnostic, not a realistic performance estimate.
- Backend suite: **186 passed, 0 failed**. Frontend ESLint passed. Vite production build passed.
- No merge, commit, push, production change, or deployment was performed.

## Changed files

- `backend/src/services/goldScoringV2.js` — family scoring, normalization, neutral/conflict states, and driver provenance.
- `backend/src/services/cotService.js` — cached public CFTC COT adapter and explicit ETF-feed unavailable state.
- `backend/src/services/macroBacktestService.js` — chronological as-of scoring and legacy comparison metrics.
- `backend/scripts/backtest-macro-v2.cjs`, `backend/package.json` — read-only Atlas/FRED runner and package command.
- `backend/src/services/dashboardService.js`, `backend/src/controllers/fredController.js` — canonical score wiring and independent technical/positioning sections.
- `backend/src/services/fredService.js`, `backend/src/services/macroPresentation.js` — CPI and monthly/annual presentation metadata.
- `backend/frontend/src/App.jsx`, `backend/frontend/src/components/GoldScorePanel.jsx`, `backend/frontend/src/pages/GoldScorePage.jsx`, `backend/frontend/src/pages/MacroPage.jsx`, `backend/frontend/src/index.css` — family breakdown, separate context cards, policy/CPI/freshness display.
- `backend/test/goldScoringV2.test.cjs`, `backend/test/positioningAndBacktest.test.cjs`, `backend/test/macroPresentation.test.cjs` — score bounds, conflicts/neutrals, COT parsing, point-in-time behavior, duplicate/empty candles, and monthly/annual presentation.

## Remaining review gates

1. Restore Atlas DNS/connectivity and run V2 versus legacy on identical stored candle periods with realistic documented spread, commission, and slippage assumptions.
2. Review factor membership, horizons, normalization lookback, family caps, and neutral/conflict thresholds. Current values are a first testable implementation, not empirically selected weights.
3. Select a reliable consensus and release-calendar source with historical forecast vintages before calculating surprises or showing forecasts.
4. Add live ALFRED revision comparison if card-level revision amounts are required. Current cards disclose that revision values are unavailable.
5. Resolve a maintainable, permitted machine-readable WGC flow source. Keep ETF values unavailable until then.
6. Decide whether a numeric technical summary is useful. Preserve existing technical states unless an independently tested aggregation is accepted.
7. Perform mobile visual review with a connected browser/device. No production visual inspection or deployment was performed.

Research review and approval are required before merging or deploying this branch.

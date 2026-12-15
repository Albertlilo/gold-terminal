import { getGoldSession } from "./lib/goldSession";
import AccountGate from './components/AccountGate';
import { accountFetch } from './lib/accountClient';
import DashboardDataStatus from "./components/DashboardDataStatus";
import TechnicalsPage from "./pages/TechnicalsPage";
import IndicatorsPage from "./pages/IndicatorsPage";
import { useEffect, useRef, useState } from "react";
import Sidebar from "./components/Sidebar";
import HomePage from "./pages/HomePage";
import GoldScorePage from "./pages/GoldScorePage";
import MacroPage from "./pages/MacroPage";
import MarketsPage from "./pages/MarketsPage";
import { useGoldQuoteStream } from "./lib/useGoldQuoteStream";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL ||
  "https://gold-terminal-ufv4.onrender.com";

const DASHBOARD_REFRESH_MS = 30000;

function App() {
  const [dashboardData, setDashboardData] = useState(null);
  const [lastSuccessAt, setLastSuccessAt] = useState(null);
  const [dashboardError, setDashboardError] = useState("");
  const [dashboardBusy, setDashboardBusy] = useState(false);
  const retryDashboard = useRef(() => {});
  const [activePage, setActivePage] = useState(() => new URLSearchParams(window.location.search).get('page') === 'technicals' ? 'technicals' : 'home');
  const [currentTime, setCurrentTime] = useState(new Date());
  const { quote: liveQuote, connected: quoteStreamConnected } = useGoldQuoteStream();

  const previousGoldPrice = useRef(null);

  const [goldMovement, setGoldMovement] = useState("Waiting...");
  const [goldChange, setGoldChange] = useState(0);
  const [goldChangePercent, setGoldChangePercent] = useState(0);
  const [goldHistory, setGoldHistory] = useState([]);

  const [sessionHigh, setSessionHigh] = useState(null);
  const [sessionLow, setSessionLow] = useState(null);

  useEffect(() => {
    const price = liveQuote?.price;
    if (!Number.isFinite(price) || price <= 0 || liveQuote.priceSource !== "websocket") return;
    const receivedAt = Date.parse(liveQuote.receivedAt);
    if (!Number.isFinite(receivedAt) || Date.now() - receivedAt > 90000) return;

    if (previousGoldPrice.current !== null) {
      const change = price - previousGoldPrice.current;
      setGoldChange(change);
      setGoldChangePercent((change / previousGoldPrice.current) * 100);
      setGoldMovement(change > 0 ? "↑ Rising" : change < 0 ? "↓ Falling" : "→ Flat");
    }
    previousGoldPrice.current = price;
    setGoldHistory(history => [
      ...history.slice(-19),
      { price, time: new Date(receivedAt).toLocaleTimeString() },
    ]);
    setSessionHigh(high => high === null ? price : Math.max(high, price));
    setSessionLow(low => low === null ? price : Math.min(low, price));
  }, [liveQuote]);

  useEffect(() => {
    let disposed = false;
    let inFlight = false;
    let controller;
    const fetchDashboard = async () => {
      if (inFlight || disposed) return;
      inFlight = true;
      setDashboardBusy(true);
      controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 65000);
      try {
        const response = await accountFetch(
          `${API_BASE_URL}/api/fred/dashboard`, { signal: controller.signal }
        );

        if (!response.ok) {
          throw new Error(
            `Dashboard request failed: ${response.status}`
          );
        }

        const data = await response.json();
        if (disposed) return;
        if (!data?.market) throw new Error("Incomplete dashboard response");
        const staleData = data?.meta?.status === "stale";
        const partialData = data?.meta?.status === "partial";
        setDashboardError(staleData || partialData
          ? (data.meta.warning || "Economic readings are unavailable because their provider could not refresh.")
          : "");
        const closed = !getGoldSession().isOpen || data?.market?.xauusd?.marketClosed;
        if (closed && previousGoldPrice.current !== null) data.market.xauusd.price = previousGoldPrice.current;
        const newGoldPrice = data?.market?.xauusd?.price;
        if (closed) { setGoldMovement("Market closed"); setGoldChange(0); setGoldChangePercent(0); }

        if (!closed && Number.isFinite(newGoldPrice) && newGoldPrice > 0 && !data.market.xauusd.stale) {
          setGoldHistory((history) => [
            ...history.slice(-19),
            {
              price: newGoldPrice,
              time: new Date().toLocaleTimeString(),
            },
          ]);

          setSessionHigh((currentHigh) =>
            currentHigh === null
              ? newGoldPrice
              : Math.max(currentHigh, newGoldPrice)
          );

          setSessionLow((currentLow) =>
            currentLow === null
              ? newGoldPrice
              : Math.min(currentLow, newGoldPrice)
          );

          if (previousGoldPrice.current !== null) {
            const change =
              newGoldPrice - previousGoldPrice.current;

            const changePercent =
              (change / previousGoldPrice.current) * 100;

            setGoldChange(change);
            setGoldChangePercent(changePercent);

            if (change > 0) {
              setGoldMovement("↑ Rising");
            } else if (change < 0) {
              setGoldMovement("↓ Falling");
            } else {
              setGoldMovement("→ Flat");
            }
          }

          previousGoldPrice.current = newGoldPrice;
        }

        if (closed && previousGoldPrice.current === null && Number.isFinite(newGoldPrice)) previousGoldPrice.current = newGoldPrice;
        setDashboardData(data);
        const providerSuccessAt = Date.parse(data?.meta?.lastProviderSuccessAt);
        setLastSuccessAt(staleData
          ? (Number.isFinite(providerSuccessAt) ? providerSuccessAt : null)
          : Date.now());
      } catch (error) {
        if (!disposed) setDashboardError(error.name === "AbortError"
          ? "The dashboard request timed out. The server may be waking up."
          : "Dashboard data is unavailable. The server or its data provider could not complete the request.");
      } finally {
        clearTimeout(timeout);
        inFlight = false;
        if (!disposed) setDashboardBusy(false);
      }
    };

    retryDashboard.current = fetchDashboard;
    const initialRequest = setTimeout(fetchDashboard, 0);

    const dashboardInterval = setInterval(
      fetchDashboard,
      DASHBOARD_REFRESH_MS
    );

    return () => {
      disposed = true;
      clearTimeout(initialRequest);
      clearInterval(dashboardInterval);
      controller?.abort();
    };
  }, []);

  useEffect(() => {
    const clockInterval = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);

    return () => clearInterval(clockInterval);
  }, []);

  const liveQuoteAge = liveQuote?.receivedAt ? currentTime.getTime() - Date.parse(liveQuote.receivedAt) : Infinity;
  const goldPrice = Number.isFinite(liveQuote?.price) && liveQuoteAge <= 90000
    ? liveQuote.price.toFixed(2)
    : typeof dashboardData?.market?.xauusd?.price === "number"
      ? dashboardData.market.xauusd.price.toFixed(2)
      : dashboardError || dashboardData ? "Unavailable" : "Loading...";

  const sessionClosed = !getGoldSession(currentTime.getTime()).isOpen;
  const displayedMovement = sessionClosed ? "Market closed" : goldMovement;
  const displayedChange = sessionClosed ? 0 : goldChange;
  const displayedChangePercent = sessionClosed ? 0 : goldChangePercent;

  const goldScore =
    dashboardData?.gold?.score?.totalScore ?? "--";

  const goldSummary =
    dashboardData?.gold?.summary ?? (dashboardError ? "Macro data unavailable" : "Loading macro signals...");

  const realYield =
    dashboardData?.realYields?.tenYearRealYield?.value ?? "--";

  const dollarIndex =
    dashboardData?.currency?.dollarIndex?.value ?? "--";

  const inflation =
    dashboardData?.inflation?.tenYearBreakeven?.value ?? "--";

  const vix =
    dashboardData?.risk?.vix?.value ?? "--";

  const unemployment =
    dashboardData?.labour?.unemploymentRate?.value ?? "--";

  const fedFunds =
    dashboardData?.rates?.fedFunds?.value ?? "--";

  const m2 =
    dashboardData?.liquidity?.m2MoneySupply?.value ?? "--";

  const tenYearYield =
    dashboardData?.rates?.tenYear?.value ?? "--";

  const sessionRange =
    sessionHigh !== null && sessionLow !== null
      ? sessionHigh - sessionLow
      : null;

  return (
    <div className="app">
      <Sidebar
        activePage={activePage}
        setActivePage={setActivePage}
      />

      <main className="dashboard">
        <DashboardDataStatus
          lastSuccessAt={lastSuccessAt}
          busy={dashboardBusy}
          error={dashboardError}
          now={currentTime.getTime()}
          onRetry={() => retryDashboard.current()}
        />
        <div className="page-stage" key={activePage}>
        {activePage === "home" && (
          <HomePage
            dashboardData={dashboardData}
            currentTime={currentTime}
            goldPrice={goldPrice}
            goldScore={goldScore}
            goldSummary={goldSummary}
            dollarIndex={dollarIndex}
            tenYearYield={tenYearYield}
            realYield={realYield}
            inflation={inflation}
            fedFunds={fedFunds}
            unemployment={unemployment}
            vix={vix}
            m2={m2}
            goldMovement={displayedMovement}
            goldChange={displayedChange}
            goldChangePercent={displayedChangePercent}
            sessionHigh={sessionHigh}
            sessionLow={sessionLow}
            sessionRange={sessionRange}
          />
        )}

        {activePage === "goldScore" && (
          <GoldScorePage
            dashboardData={dashboardData}
            currentTime={currentTime}
            onNavigate={setActivePage}
          />
        )}

        {activePage === "macro" && (
          <MacroPage
            dashboardData={dashboardData}
            currentTime={currentTime}
          />
        )}

        {activePage === "markets" && (
          <MarketsPage
            dashboardData={dashboardData}
            currentTime={currentTime}
            goldPrice={goldPrice}
            goldMovement={displayedMovement}
            goldChange={displayedChange}
            goldChangePercent={displayedChangePercent}
            goldHistory={goldHistory}
            realYield={realYield}
            dollarIndex={dollarIndex}
            sessionHigh={sessionHigh}
            sessionLow={sessionLow}
            sessionRange={sessionRange}
          />
        )}

        {activePage === "technicals" && (
          <TechnicalsPage
            lastSuccessAt={lastSuccessAt}
            dashboardError={dashboardError}
            dashboardData={dashboardData}
            currentTime={currentTime}
            goldHistory={goldHistory}
            goldPrice={goldPrice}
            goldMovement={displayedMovement}
            goldChange={displayedChange}
            goldChangePercent={displayedChangePercent}
            liveQuote={liveQuoteAge <= 90000 ? liveQuote : null}
            quoteStreamConnected={quoteStreamConnected}
          />
        )}

        {activePage === "indicators" && (
          <IndicatorsPage currentTime={currentTime} />
        )}
        </div>
      </main>
    </div>
  );
}

export default function ProtectedApp() { return <AccountGate><App /></AccountGate>; }

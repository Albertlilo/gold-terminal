import PageHeader from "../components/PageHeader";
import GoldScorePanel from "../components/GoldScorePanel";

function GoldScorePage({ dashboardData, currentTime, onNavigate }) {
  return (
    <>
      <PageHeader
        title="Gold Score Dashboard"
        subtitle="Macro conditions only · technical analysis and positioning stay separate"
        currentTime={currentTime}
      />

      <GoldScorePanel gold={dashboardData?.gold} />

      <section className="card-grid v2-context-grid" aria-label="Independent analysis views">
        <article className="card">
          <span className="section-label">Technical analysis · separate</span>
          <h2>Price-action engine</h2>
          <p>{dashboardData?.technical?.explanation ?? "Daily, 1H, and 5M technical analysis is separate from the macro score."}</p>
          <button type="button" className="secondary-button" onClick={() => onNavigate?.("technicals")}>Open Technicals</button>
        </article>
        <article className="card">
          <span className="section-label">Institutional positioning · separate</span>
          <h2>CFTC managed money</h2>
          {dashboardData?.positioning?.cot?.latest ? <>
            <p>Net position: <strong>{dashboardData.positioning.cot.latest.netManagedMoney.toLocaleString()} contracts</strong> ({dashboardData.positioning.cot.latest.netPercentOpenInterest.toFixed(1)}% of open interest)</p>
            <p>Weekly change: <strong>{Number.isFinite(dashboardData.positioning.cot.weeklyNetChange) ? `${dashboardData.positioning.cot.weeklyNetChange > 0 ? "+" : ""}${dashboardData.positioning.cot.weeklyNetChange.toLocaleString()} contracts` : "Unavailable"}</strong></p>
            <p>Report date: <strong>{dashboardData.positioning.cot.reportAsOfDate}</strong> · Checked: <strong>{londonTime(dashboardData.positioning.cot.checkedAt)}</strong></p>
            <small>{dashboardData.positioning.cot.freshness}. Weekly positioning is delayed context, not a live signal.</small>
            <p><a href={dashboardData.positioning.cot.sourceUrl} target="_blank" rel="noreferrer">CFTC source · Disaggregated futures-only</a></p>
            <small>Source reliability: official CFTC report. Publication time is not supplied with this dataset.</small>
          </> : <p role="status">CFTC positioning unavailable{dashboardData?.positioning?.cot?.checkedAt ? ` · checked ${londonTime(dashboardData.positioning.cot.checkedAt)}` : ""}. No estimate is substituted.</p>}
          <hr />
          <h3>Gold ETF flows</h3>
          <p>{dashboardData?.positioning?.etfFlows?.reason ?? "No verified flow value is available."}</p>
          <p><a href={dashboardData?.positioning?.etfFlows?.sourceUrl ?? "https://www.gold.org/goldhub/data/gold-etfs-holdings-and-flows"} target="_blank" rel="noreferrer">World Gold Council source</a></p>
          <small>Positioning context is separate. No validated combined positioning score is applied.</small>
        </article>
      </section>

      <section className="about-score-panel">
        <div className="about-score-header">
          <span className="section-label">
            About The Model
          </span>

          <h2>How the Gold Score works</h2>

          <p>
            The Gold Score is not a price prediction. It is a live macro
            conditions model that measures whether the current environment is
            more supportive or more restrictive for gold.
          </p>
        </div>

        <div className="about-score-grid">
          <ScoreExplainer
            title="Total Score"
            value="Bullish minus Bearish"
            description="The final score compares supportive gold forces against restrictive forces. A positive score leans bullish, a negative score leans bearish, and zero means forces are balanced."
          />

          <ScoreExplainer
            title="Bullish Points"
            value="Support for gold"
            description="Bullish points come from indicators that are currently helping gold, such as falling real yields, a weaker dollar, rising stress, or softer labour momentum."
          />

          <ScoreExplainer
            title="Bearish Points"
            value="Pressure on gold"
            description="Bearish points come from indicators that are currently pressuring gold, such as rising real yields, a stronger dollar, lower stress, or strong jobs data."
          />

          <ScoreExplainer
            title="Directional strength"
            value="Strength of the signal"
            description="Directional strength is the absolute net score divided by the maximum score. It stays low when bullish and bearish forces offset each other, even if every indicator is active. It is not a probability of trade success."
          />

          <ScoreExplainer
            title="Lean"
            value="Current direction"
            description="Lean translates the score into plain English. It helps show whether gold has a bullish lean, bearish lean, or no clear lean."
          />

          <ScoreExplainer
            title="Neutral Score"
            value="Not a bearish signal"
            description="A neutral score does not mean gold cannot rise. It means the macro indicators currently connected to the model do not show a clear directional edge."
          />
        </div>
      </section>
    </>
  );
}

function londonTime(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return "Not available";
  return new Date(value).toLocaleString("en-GB", { timeZone: "Europe/London" });
}

function ScoreExplainer({
  title,
  value,
  description,
}) {
  return (
    <div className="score-explainer-card">
      <span>{title}</span>
      <h3>{value}</h3>
      <p>{description}</p>
    </div>
  );
}

export default GoldScorePage;

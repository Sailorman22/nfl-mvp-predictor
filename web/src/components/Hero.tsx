import type { DashboardData } from "../types";
import { num, ordinal, pct } from "../lib/format";
import { rankBy } from "../lib/model";
import { MilestoneTrack } from "./MilestoneTrack";
import { PlayerAvatar } from "./PlayerAvatar";

function verdict(aware: number, blind: number, market: number | null) {
  if (aware >= 0.4) return { tone: "yes", headline: "Yes — he's the favorite.", kicker: "The model has JSN on top even after the QB penalty." };
  if (aware >= 0.2) return { tone: "maybe", headline: "Possible — a real contender.", kicker: "Still behind on the position-aware model, but within reach." };
  if (blind >= 0.25 || (market ?? 0) >= 0.1)
    return {
      tone: "longshot",
      headline: "Long shot — but a live one.",
      kicker: "His production says contender. 69 seasons of AP voting history say otherwise.",
    };
  return { tone: "no", headline: "Unlikely.", kicker: "Neither the model nor the market sees a realistic path." };
}

export function Hero({ data }: { data: DashboardData }) {
  const jp = data.jsn_path;
  const jsn = data.candidates.find((c) => c.name === jp.player_name);
  const market = jsn?.market_implied_prob ?? null;
  const odds = jsn?.market_odds_american ?? null;
  const blindRank = rankBy(data.candidates, "blind").findIndex((c) => c.name === jp.player_name) + 1 || null;
  const v = verdict(jp.current_prob, jp.current_prob_position_blind, market);
  const cs = jp.current_stats;
  const pb = jp.position_bias;
  const marketMultiple = market && jp.current_prob > 0 ? market / jp.current_prob : null;

  return (
    <section className="hero" id="verdict" aria-labelledby="hero-title">
      <div className="hero-glow" aria-hidden />
      <div className="hero-grid">
        <div className="hero-main">
          <p className="eyebrow">
            The verdict · {data.meta.season} season · entering Week {data.meta.remaining_weeks[0]}
          </p>
          <div className="hero-title-row">
            <div className="hero-portrait">
              <PlayerAvatar
                name={jp.player_name}
                team={jp.team}
                src={jsn?.headshot_url}
                size={112}
                variant="portrait"
              />
              <span className="hero-portrait-tag">
                {jp.position} · {jp.team}
              </span>
            </div>
            <h1 id="hero-title">
              Can <span className="accent">{jp.player_name}</span> win the {data.meta.season} NFL MVP?
            </h1>
          </div>
          <p className={`verdict verdict-${v.tone}`}>
            <strong>{v.headline}</strong> <span>{v.kicker}</span>
          </p>

          <div className="hero-probs">
            <div className="hero-prob hero-prob-aware">
              <div className="hero-prob-label">
                <span className="swatch swatch-aware" aria-hidden /> Position-Aware model
              </div>
              <div className="hero-prob-value">{pct(jp.current_prob)}</div>
              <div className="hero-prob-sub">Ranks {ordinal(jp.current_rank)} · trained on real AP voting</div>
            </div>
            <div className="hero-prob hero-prob-blind">
              <div className="hero-prob-label">
                <span className="swatch swatch-blind" aria-hidden /> Position-Blind model
              </div>
              <div className="hero-prob-value">{pct(jp.current_prob_position_blind)}</div>
              <div className="hero-prob-sub">
                {blindRank ? `Ranks ${ordinal(blindRank)}` : "—"} · QB indicator removed
              </div>
            </div>
            <div className="hero-prob hero-prob-market">
              <div className="hero-prob-label">
                <span className="swatch swatch-market" aria-hidden /> Betting market
              </div>
              <div className="hero-prob-value">{odds ?? "—"}</div>
              <div className="hero-prob-sub">
                {pct(market)} implied{marketMultiple ? ` · ${marketMultiple.toFixed(1)}× the aware model` : ""}
              </div>
            </div>
          </div>
        </div>

        <aside className="hero-side">
          <div className="hero-statline" aria-label="JSN season stats through Week 16">
            <div><span className="big">{num(cs.receptions)}</span><span className="lbl">Rec</span></div>
            <div><span className="big">{num(cs.receiving_yards)}</span><span className="lbl">Rec Yds</span></div>
            <div><span className="big">{num(cs.receiving_tds)}</span><span className="lbl">Rec TD</span></div>
            <div>
              <span className="big">{cs.team_wins}-{cs.team_losses}</span>
              <span className="lbl">SEA · {ordinal(cs.playoff_seed)} seed</span>
            </div>
          </div>

          <MilestoneTrack yards={cs.receiving_yards} />
          <div className="milestone-chips">
            <span className="chip">
              <b>{num(jp.milestones.yards_to_megatron_1964)}</b> yds to Megatron's 1,964 record
            </span>
            <span className="chip chip-accent">
              <b>{num(jp.milestones.yards_to_2000)}</b> yds to the first 2,000-yard season
            </span>
          </div>

          <div className="callout" role="note">
            <div className="callout-big">{pb.historical_wr_mvps}</div>
            <div>
              <strong>wide receivers have won AP MVP since 1957.</strong>{" "}
              Of the 28 winners from 1999–2025, {pb.historical_qb_mvps_1999_2025} were QBs and{" "}
              {pb.historical_rb_mvps_1999_2025} were RBs. A model trained on that history cuts a non-QB's
              odds to ~{pb.wr_penalty_odds_ratio.toFixed(2)}× — which is exactly why the two models disagree.
            </div>
          </div>
        </aside>
      </div>
    </section>
  );
}

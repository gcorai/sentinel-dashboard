import {account, demonstration, pairs, parseImport, replayDetails, rejectedStats, strategies} from "./model.mjs";

const pages = {
  overview:["Overview","Account performance and recent simulated activity."],
  replay:["Simulation replay","Step through a historical run recorded by the Python paper engine."],
  markets:["Markets","Historical midpoint prices for EUR/USD and GBP/USD."],
  trades:["Trade history","Closed simulated positions and their outcomes."],
  strategies:["Strategies","Results for each of SENTINEL’s five strategies."],
  diagnostics:["Backtest diagnostics","Cost attribution, execution outcomes, and rejected setup diagnostics."],
  learning:["Model research","Offline learning experiments and held-out pattern outcomes."],
  research:["Research","Validation trials, holdout metrics, and backtest records."],
  risk:["Risk management","Drawdown, open exposure, and engine risk controls."],
  decisions:["Rejected setups","Rejection reasons and what-if outcomes for missed setups."],
  status:["System status","Loaded files and market data availability."]
};
const node = id => document.getElementById(id);
const dollars = new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"});
const iso = new Intl.DateTimeFormat("en-GB",{timeZone:"UTC",month:"short",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const fmt = value => Number.isFinite(value) ? dollars.format(value) : "—";
const pct = value => Number.isFinite(value) ? (100*value).toFixed(1)+"%" : "—";
const num = value => Number.isFinite(value) ? value.toLocaleString("en-US") : "—";
const price = value => Number.isFinite(value) ? value.toFixed(5) : "—";
const date = value => typeof value === "string" && Number.isFinite(Date.parse(value)) ? iso.format(new Date(value)) + " UTC" : "—";
const esc = value => String(value ?? "—").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
const human = value => esc(typeof value === "string" ? value.replaceAll("_"," ") : "—");
const pairName = value => typeof value === "string" && /^[A-Z]{6}$/.test(value) ? value.slice(0,3)+"/"+value.slice(3) : esc(value);
const strategyName = value => typeof value === "string" && Object.hasOwn(strategies,value) ? strategies[value] : "—";
const tone = value => value > 0 ? "up" : value < 0 ? "down" : "";
const empty = text => `<p class="empty">${text}</p>`;
const chart = (id,label,small=false) => `<div class="chart ${small?"small":""}"><canvas id="${id}" role="img" aria-label="${label}">${label}</canvas></div>`;
const table = (label, headers, rows, message) => rows.length ?
  `<div class="table-wrap" tabindex="0" role="region" aria-label="${label}"><table aria-label="${label}"><thead><tr>${headers.map(h=>`<th scope="col">${h}</th>`).join("")}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(v=>`<td>${v}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : empty(message);
const rows = entries => entries.map(([label,value])=>`<div class="spreadrow"><span class="muted">${label}</span><strong>${value}</strong></div>`).join("");
const metric = (label,value,note,style="") => `<article class="panel"><div class="metric-label">${label}</div><div class="value ${style}">${value}</div><p class="metric-note">${note}</p></article>`;
const panel = (title,body,extra="") => `<section class="panel ${extra}"><h2>${title}</h2>${body}</section>`;

let data = demonstration();
let demo = true;
let loaded = {};
let tradeFilter = "all";
let learningId = "";
let diagnosticStrategy = "trend";
let outcomeKind = "filled";
let contextStrategy = "all";
let riskObserver;
let replayIndex = 0;
let replayTimer = null;
let replaySpeed = 4;

function pauseReplay() {
  if (replayTimer !== null) clearTimeout(replayTimer);
  replayTimer = null;
}

function resetReplay() {
  pauseReplay();
  replayIndex = 0;
}
const failures = {trade:"Import a paper ledger to see simulated trades.",research:"Import a validation report to see research results.",ledger:"Import a paper ledger to see account data."};

function tradeTable(trades, limit) {
  const items = [...trades].reverse().slice(0,limit);
  return table("Closed positions",["Pair","Strategy","Side","Closed (UTC)","Exit","Net P&L"],
    items.map(t=>[pairName(t.pair),strategyName(t.strategy),t.direction===1?"Long":"Short",
      date(t.exit_time),human(t.exit_reason),`<span class="mono ${tone(t.pnl)}">${fmt(t.pnl)}</span>`]),
    data.ledger ? "No closed trades match this view." : failures.trade);
}

function marketList() {
  return Object.fromEntries(pairs.map(pair=>[pair, data.candles?.[pair]?.length ?
    data.candles[pair] : [...(data.ledger?.history[pair] ?? [])].sort((a,b)=>Date.parse(a.time)-Date.parse(b.time))]));
}

function miniMarket(pair,bars,small) {
  const last = bars.at(-1);
  const change = last && bars[0] ? last.close / bars[0].close - 1 : null;
  return `<div class="market-mini"><div class="spreadrow"><div><h3>${pairName(pair)}</h3>
    <p class="metric-note">${last ? date(last.time) : "Historical candles unavailable"}</p></div><div class="mono"><strong>${price(last?.close)}</strong>
    ${last ? `<div class="${tone(change)}">${change>0?"+":""}${pct(change)}</div>` : ""}</div></div>
    ${bars.length > 1 ? chart("chart-"+pair,`${pairName(pair)} historical midpoint close, from ${price(bars[0].close)} to ${price(last.close)}`,small) :
    empty(last?"Import more candles for a chart.":"Import a candle CSV or ledger.")}</div>`;
}

function renderOverview(stats,market) {
  const ledger = data.ledger;
  return `<div class="grid metrics">
    ${metric("Virtual balance",fmt(ledger?.cash),"Cash after closed positions")}
    ${metric("Simulated net P&L",fmt(stats?.pnl),"Realized after modeled costs",tone(stats?.pnl))}
    ${metric("Win rate",pct(stats?.winRate),stats?`${stats.wins} of ${stats.trades.length} closed trades`:"Closed trades only")}
    ${metric("Maximum drawdown",pct(ledger?.drawdown),"Recorded by the engine")}
  </div>
  <div class="grid split">
    <section class="panel feature"><div class="rowhead"><h2>Account equity</h2><span class="pill">USD</span></div>
    <p>Realized balance over closed trades</p>${stats?.trades.length ? chart("equity","Realized account balance, ending at "+fmt(ledger.cash)) : empty(ledger?"No closed trades to chart yet.":failures.ledger)}
    <div class="spreadrow"><span class="muted">Latest marked equity</span><strong>${fmt(stats?.equity)}</strong></div></section>
    <section class="panel"><div class="rowhead"><h2>Market prices</h2><a class="text-link" href="#markets">View charts</a></div>
    ${pairs.map(pair=>miniMarket(pair,market[pair],true)).join("")}</section>
  </div>
  <div class="grid split">
    <section class="panel"><div class="rowhead"><h2>Recent simulated trades</h2><a class="text-link" href="#trades">All trades</a></div>
    ${tradeTable(stats?.trades ?? [],5)}</section>
    <section class="panel"><div class="rowhead"><h2>Strategy results</h2><a class="text-link" href="#strategies">All strategies</a></div>
    ${rows(Object.entries(strategies).map(([key,label])=>{
      const trades = stats?.trades.filter(item=>item.strategy===key);
      return [label,trades ? fmt(trades.reduce((sum,t)=>sum+t.pnl,0)) : "—"];
    }))}</section>
  </div>`;
}

function renderStrategies(stats) {
  return `<div class="grid halves">${Object.entries(strategies).map(([key,label])=>{
    const trades=stats?.trades.filter(item=>item.strategy===key);
    const holdout=data.report?.research[key]?.holdout;
    const enabled=data.report?.rules.some(item=>item.strategy===key);
    return panel(label,rows([
      ["Validation status",enabled===undefined?"Report unavailable":enabled?"Qualified":"Did not qualify"],
      ["Closed simulated trades",num(trades?.length)],
      ["Simulated net P&L",trades ? fmt(trades.reduce((sum,item)=>sum+item.pnl,0)) : "—"],
      ["Win rate",pct(trades?.length ? trades.filter(t=>t.pnl>0).length/trades.length : null)],
      ["Holdout expectancy",fmt(holdout?.expectancy)]
    ]));
  }).join("")}</div>`;
}

function renderResearch(stats) {
  const report=data.report;
  const summary = !report ? empty(failures.research) : rows([
    ["Interval",esc(report.interval ?? "Unavailable")],["Holdout begins",date(report.holdout_start)],
    ["Validated through",date(report.validated_through)],["Qualified strategies",report.rules.length ? report.rules.map(rule=>strategyName(rule.strategy)).join(", ") : "None"],
    ["Holdout net P&L",fmt(report.portfolio.net)],["Holdout closed trades",num(report.portfolio.trades)],
    ["Holdout maximum drawdown",pct(report.portfolio.drawdown)],
    ["Holdout expectancy",fmt(report.portfolio.expectancy)]
  ]);
  const trials = !report ? [] : Object.keys(strategies).filter(key=>Object.hasOwn(report.research,key)).map(key=>{
    const record=report.research[key], result=record.holdout;
    return [strategyName(key),num(record.trials.length),num(record.selected?.threshold),
      num(record.selected?.reward),num(record.selected?.lookback),num(record.selected?.max_bars),
      num(result.trades),fmt(result.net),pct(result.drawdown)];
  });
  return `<div class="grid halves">${panel("Portfolio holdout",summary)}
  ${panel("Imported simulation",stats ? rows([["Scope","Loaded ledger"],["Last processed",date(data.ledger.cursor)],
    ["Net P&L",fmt(stats.pnl)],["Closed trades",num(stats.trades.length)],
    ["Win rate",pct(stats.winRate)],["Recorded maximum drawdown",pct(data.ledger.drawdown)]]) : empty(failures.ledger))}</div>
  ${panel("Strategy holdouts and selected settings",table("Strategy holdouts",
    ["Strategy","Trials","Threshold","Reward / risk","Lookback","Max bars","Trades","Net P&L","Drawdown"],trials,failures.research))}`;
}

function renderLearning() {
  const reports=Object.values(data.learning ?? {});
  const selected=data.learning?.[learningId] ?? reports.at(-1);
  if (!selected) return panel("Model experiments",empty("Import a SENTINEL model research JSON to compare models and explore patterns."));
  const {identity,statistics,folds}=selected;
  const cohortLabel=selected.outcome_origin==="counterfactual"?"Rejected what-if outcomes":"Filled simulated trades";
  const decimal=value=>Number.isFinite(value)?value.toFixed(3):"—";
  const meanR=value=>Number.isFinite(value)?value.toFixed(2)+" R":"—";
  const sameStudy=item=>["data_id","ledger_id","report_id","train_until","holdout_from"].every(key=>
    typeof identity[key]==="string" && identity[key]===item.identity[key]) && item.synthetic===selected.synthetic && (item.outcome_origin ?? "filled")===(selected.outcome_origin ?? "filled");
  const cohort=selected.contexts.filter(item=>item.origin===outcomeKind &&
    (contextStrategy==="all" || item.strategy===contextStrategy));
  const foldRows=["train","validation","holdout"].map(key=>[human(key),num(folds[key].samples),
    num(folds[key].days),num(folds[key].wins)]);
  return `<div class="grid halves">
    ${panel("Model version",`<label class="inline">Version <select id="learning-model">
      ${reports.map(item=>`<option value="${esc(item.model_id)}" ${item===selected?"selected":""}>${esc(item.model_id)}${item.synthetic?" · synthetic":""}</option>`).join("")}
    </select></label>`+rows([["Source",selected.synthetic?"Synthetic · software test":"User-supplied data"],
      ["Status","Research only"],["Training cohort",cohortLabel],["Model","Regularized logistic classifier"],["Selected penalty",decimal(selected.model.penalty)],
      ["Validation begins",date(identity.train_until)],["Model evaluation begins",date(identity.holdout_from)]]))}
    ${panel("Learning statistics",rows([["Signal timestamps",num(statistics.signal_timestamps)],
      ["Resolved outcomes with features",num(statistics.resolved_outcomes)],
      ["Skipped for insufficient feature history",num(statistics.no_feature_history)],
      ["Removed at split boundaries",num(statistics.purged_boundary_outcomes)],
      ["Holdout what-if outcomes",num(statistics.holdout_counterfactuals)]])
      +table("Chronological splits",["Split",cohortLabel,"Signal days","Wins"],foldRows,"No splits recorded."))}
  </div>
  <div class="section">${panel("Same-split comparison",
    (selected.study_scope ? `<p>${esc(selected.study_scope)}</p>` : "")+
    "<p>Lower Brier scores indicate more accurate probabilities. Mean R is per selected outcome, without portfolio re-simulation.</p>"+
    table("Model holdout comparisons",["Model","Samples","Brier","Accuracy","Selected","Selected mean R"],
      selected.comparisons.map(item=>[human(item.model),num(item.holdout.samples),decimal(item.holdout.brier),
        pct(item.holdout.accuracy),num(item.holdout.selected),meanR(item.holdout.selected_mean_r)]),
      "No comparisons recorded.")+
    table("Imported model versions",["Version","Comparable sample","Holdout Brier","Holdout accuracy"],
      reports.map(item=>{const holdout=item.comparisons.find(result=>result.model==="regularized_logistic")?.holdout;
        return [esc(item.model_id),sameStudy(item)?"Same split and inputs":"Different study",
          decimal(holdout?.brier),pct(holdout?.accuracy)];}),"No versions imported."))}</div>
  <div class="section">${panel("Validation trials",table("Regularization trials",["Penalty","Validation Brier","Accuracy"],
    selected.validation_candidates.map(item=>[decimal(item.penalty),decimal(item.brier),pct(item.accuracy)]),
    "No trials recorded."))}</div>
  ${panel("Holdout patterns by regime",
    `<div class="inline replay-controls"><label class="inline">Outcomes <select id="learning-origin">
    <option value="filled" ${outcomeKind==="filled"?"selected":""}>Filled trades</option>
    <option value="counterfactual" ${outcomeKind==="counterfactual"?"selected":""}>Rejected what-if</option></select></label>
    <label class="inline">Strategy <select id="learning-strategy">
    <option value="all">All strategies</option>${Object.entries(strategies).map(([key,label])=>
      `<option value="${key}" ${contextStrategy===key?"selected":""}>${label}</option>`).join("")}
    </select></label></div>`
    + table("Held-out pattern outcomes",["Regime","Strategy","Pattern","Samples","Signal days","Win rate","Mean R","Support"],
      cohort.map(item=>[esc(item.regime),strategyName(item.strategy),human(item.pattern),num(item.samples),
        num(item.signal_days),pct(item.win_rate),meanR(item.mean_r),item.limited_support?"Limited":"Descriptive"]),
      "No matching held-out outcomes."))}`;
}

function renderDiagnostics() {
  const audit=data.diagnostics;
  if (!audit) return panel("Backtest audit",empty("Import a SENTINEL backtest diagnostics JSON."));
  const meanR=value=>Number.isFinite(value)?value.toFixed(2)+" R":"—";
  const candidate=audit.strategies[diagnosticStrategy];
  const coverage=audit.coverage;
  const gaps=coverage?.classification_counts;
  const coverageView=gaps ? `<div class="section">${panel("Quote coverage",rows([
    ["Likely holiday session gaps",num(gaps.likely_holiday_session_closure)],
    ["Recurring source-session gaps",num(gaps.recurring_source_session_gap)],
    ["Unexplained source gaps",num(gaps.unexplained_source_gap)],
    ["Reserved test archives",num(coverage.reserved_archives)],
    ["Reserved test data","Coverage checked only"]
  ]))}</div>` : "";
  return `<div class="section">${panel("Frozen strategy holdout",`<p>${date(audit.holdout_start)} – ${date(audit.holdout_end)}.
    ${audit.synthetic?"Synthetic software test. ":""}Gross adds modeled costs back to the same fills. This holds entries and exits fixed.</p>`+
    table("Holdout costs",["Strategy","Gross P&L","Spread","Slippage","Net P&L","Stops","Closed trades","Drawdown"],
      Object.entries(strategies).map(([id,label])=>{const row=audit.strategies[id];return [label,fmt(row.cost_addback),fmt(row.spread),fmt(row.slippage),fmt(row.net),
          num(row.stop_exits), num(row.count), pct(row.drawdown)];}),"No strategy data."))}</div>
  <div class="section">${panel("Entry and exit behavior",
    `<label class="inline">Strategy <select id="diagnostic-strategy">${Object.entries(strategies).map(([key,label])=>
      `<option value="${key}" ${diagnosticStrategy===key?"selected":""}>${label}</option>`).join("")}</select></label>`+
    rows([["Median entry spread",num(candidate.median_entry_spread)+" pips"],
      ["Median holding time",num(candidate.median_holding_bars)+" candles"],
      ["Average winner",fmt(candidate.mean_win)],["Average loser",fmt(candidate.mean_loss)]])+
    table("Execution breakdown",["Dimension","Group","Trades","Net P&L","Mean R"],
      ["pair","direction","session","exit_reason","regime"].flatMap(group=>candidate.outcomes_by[group].map(item=>
        [human(group),esc(item.group),num(item.count),fmt(item.net),meanR(item.mean_r)])),"No closed trades."))}</div>
  ${coverageView}${panel("Later replay • rejected what-if outcomes",`<p>Reason counts overlap. Outcomes are independent hypotheticals and are not portfolio trades.</p>`+
    rows([["Portfolio net P&L",fmt(audit.portfolio.net)],["Portfolio trades",num(audit.portfolio.count)],
      ["Rejected",num(audit.rejected.count)],["Resolved",num(audit.rejected.resolved)]])+
    table("Rejected by strategy",["Strategy","Rejected","Resolved","Positive","Mean R"],
      audit.rejected.strategies.map(item=>[strategyName(item.strategy),num(item.rejected),num(item.resolved),
        num(item.positive),meanR(item.mean_r)]),"No rejected opportunities.")+
    table("Rejection reasons",["Reason","Rejected","Resolved","Mean R"],
      audit.rejected.reasons.map(item=>[human(item.reason),num(item.rejected),num(item.resolved),meanR(item.mean_r)]),
      "No rejection reasons."))}`;
}

function renderRisk(stats) {
  const ledger=data.ledger;
  return `<div class="grid halves">${panel("Account risk",ledger ? rows([
    ["Last marked equity",fmt(stats.equity)],["Equity peak",fmt(ledger.peak)],
    ["Recorded maximum drawdown",pct(ledger.drawdown)],["Open stop risk",fmt(stats.openRisk)],
    ["Gross entry exposure",fmt(stats.exposure)],["Open positions",num(ledger.positions.length)]
  ]) : empty(failures.ledger))}
  ${panel("Engine risk controls","<p>Reference limits for the current Python engine.</p>"+rows([
    ["Per-trade risk","0.5%"],["Portfolio stop risk","2%"],["Correlated stop risk","1%"],
    ["Gross leverage","5×"],["Drawdown entry gate","10%"]
  ]))}</div>${panel("Open simulated positions",table("Open simulated positions",
    ["Pair","Strategy","Side","Units","Entry","Stop","Target","Stop risk"],
    ledger?.positions.map(item=>[pairName(item.pair),strategyName(item.strategy),item.direction===1?"Long":"Short",num(item.units),
      price(item.entry),price(item.stop),price(item.target),fmt(item.risk)]) ?? [],
    ledger?"No open simulated positions.":failures.ledger))}`;
}

function renderDecisions() {
  const result=rejectedStats(data.ledger);
  return `<div class="grid halves">${panel("What-if analysis",data.ledger ? "<p>Outcomes modeled for rejected setups. R measures return relative to initial stop risk.</p>"+rows([
    ["Rejected setups",num(result.rejected.length)],["Resolved what-if outcomes",num(result.resolved.length)],
    ["Would-have-been winners",num(result.missedWins)],
    ["Average modeled return",result.average===null?"—":result.average.toFixed(2)+" R"]
  ]) : empty(failures.ledger))}${panel("Rejection reasons",result.reasons.length ? rows(result.reasons.map(([reason,count])=>[human(reason),num(count)])) :
    empty(data.ledger?"No rejected setups recorded.":failures.ledger))}</div>
  ${panel("Decision log",table("Rejected decisions",["UTC time","Pair","Strategy","Reason","Modeled outcome"],
    [...result.rejected].reverse().map(item=>[date(item.time),pairName(item.pair),strategyName(item.rule?.strategy),
      item.reasons.map(human).join(", "),Number.isFinite(item.counterfactual?.r) ? item.counterfactual.r.toFixed(2)+" R" : human(item.counterfactual_status ?? "Unresolved")]),
    data.ledger?"No rejected opportunities recorded.":failures.ledger))}`;
}

function renderStatus(market) {
  return `<div class="grid halves">${panel("Data files",rows([
    ["Paper ledger",data.ledger ? esc(loaded.ledger ?? "Demo ledger") : "Unavailable"],
    ["Validation report",data.report ? esc(loaded.report ?? "Demo report") : "Unavailable"],
    ["Research model versions",num(Object.keys(data.learning ?? {}).length)],
    ["Candle CSV",data.candles ? esc(loaded.candles ?? "Demo candles") : "Unavailable"],
    ["Ledger last processed",date(data.ledger?.cursor)],
    ["Pending simulated signals",Array.isArray(data.ledger?.pending)?num(data.ledger.pending.length):"—"]
  ]))}${panel("Runtime",rows([["Execution mode","Paper simulation only"],["Live prices","Unavailable"],
    ["Python engine status","Unavailable in static dashboard"],["File processing","Local to this browser"]]))}</div>
  ${panel("Available market history",rows(pairs.map(pair=>[pairName(pair),market[pair].length ?
    `${num(market[pair].length)} candles · ${date(market[pair].at(-1).time)}` : "Unavailable"])))}`;
}

function renderReplay() {
  const replay = data.ledger?.replay;
  if (!replay?.frames.length) return panel("Engine playback",
    empty("Choose Import files and select a replay JSON from Files. The browser reads the file locally."));
  const length = replay.frames.length;
  return `<div class="grid split">
    ${panel("Recorded equity", `<p>${replay.synthetic ? "Synthetic software-test data." : "Imported historical simulation."}
      This is recorded historical playback. The controls replay saved paper-engine decisions and do not run a live trading engine. The chart shows up to 500 frames.</p>
      <div class="replay-controls inline">
        <button id="play" type="button" class="primary">Start</button>
        <button id="pause" type="button" class="subtle" disabled>Pause</button>
        <button id="reset" type="button" class="subtle">Reset playback</button>
        <label class="inline">Frames/sec <select id="replay-speed">${[1,4,12,30].map(value=>
          `<option ${value===replaySpeed ? "selected" : ""}>${value}</option>`).join("")}</select></label>
      </div>
      <label for="replay-position" class="muted">Frame <span id="frame-count"></span></label>
      <input type="range" id="replay-position" min="0" max="${length-1}" value="${replayIndex}" />
      ${chart("replay-chart","Marked equity through the selected replay frame")}`, "feature")}
    ${panel("Selected timestamp", rows([
      ["Run status",replay.complete ? "Complete export" : "Checkpoint export"],
      ["Candle timestamp (UTC)",'<span id="frame-time"></span>'],
      ["Virtual cash",'<span id="frame-cash"></span>'],["Marked equity",'<span id="frame-equity"></span>'],
      ["Maximum drawdown so far",'<span id="frame-drawdown"></span>'],
      ["Open positions",'<span id="frame-positions"></span>'],
      ["Closed simulated trades",'<span id="frame-trades"></span>'],
      ["Logged decisions",'<span id="frame-signals"></span>'],
      ...pairs.map(pair=>[pairName(pair),`<span id="frame-${pair}"></span>`]),
      ["Validated strategies",'<span id="frame-eligible"></span>']
    ]))}
    ${panel("Strategy decisions", '<div id="frame-decisions"></div>')}
    ${panel("Simulated positions", '<div id="frame-book"></div>')}
    ${panel("Experimental research forecast", replay.research_baseline ?
      `<p>Training-only baseline probability of a positive hypothetical outcome</p>
      <div class="value">${pct(replay.research_baseline.probability)}</div>
      <p class="muted">Fixed across candles. Estimated from
      ${num(replay.research_baseline.dates)} earlier signal dates. Paper execution uses only validated strategies and risk controls.</p>` :
      empty("No time-aligned experimental forecast accompanies this export."))}
  </div>`;
}

function refreshReplay(frames) {
  const frame=frames[replayIndex];
  node("frame-count").textContent=`${replayIndex+1} / ${frames.length}`;
  node("replay-position").value=replayIndex;
  node("frame-time").textContent=date(frame.time);
  node("frame-cash").textContent=fmt(frame.cash);
  node("frame-equity").textContent=fmt(frame.equity);
  node("frame-drawdown").textContent=pct(frame.drawdown);
  node("frame-positions").textContent=num(frame.open_positions);
  node("frame-trades").textContent=num(frame.closed_trades);
  node("frame-signals").textContent=num(frame.signals);
  for (const pair of pairs) {
    const spread=frame.spreads?.[pair];
    const close=frame.prices[pair];
    node("frame-"+pair).textContent=price(close) + (Number.isFinite(spread) ?
      ` · ${(spread * 10000).toFixed(2)} pip spread` : "") +
      (typeof frame.regimes?.[pair] === "string" ? ` · ${frame.regimes[pair]}` : "");
  }
  node("frame-eligible").textContent=frame.eligible ? frame.eligible.map(strategyName).join(", ") || "None qualified" : "Unavailable";
  const detail=replayDetails(data.ledger,frame);
  node("frame-decisions").innerHTML=table("Recent strategy decisions",["Signal","Pair","Strategy","Status","Reason"],
    detail.decisions.map(item=>[date(item.time),pairName(item.pair),strategyName(item.rule?.strategy),
      human(item.status),item.reasons.map(human).join(", ") || "—"]), "No decisions at this point.");
  node("frame-book").innerHTML=table("Open simulated positions",["Pair","Side","Entry","Stop","Target"],
    detail.positions.map(item=>[pairName(item.pair),item.direction===1?"Long":"Short",
      price(item.entry),price(item.stop),price(item.target)]), "The paper portfolio is flat.");
  node("pause").disabled=replayTimer===null;
  node("play").textContent=replayIndex===frames.length-1 ? "Play again" : replayIndex ? "Resume" : "Start";
  node("play").disabled=replayTimer!==null || frames.length<2;
  paint(node("replay-chart"),frames.slice(Math.max(0,replayIndex-499),replayIndex+1).map(item=>item.equity),false,false);
}

function wireReplay(frames) {
  if (!node("play")) return;
  const update=()=>refreshReplay(frames);
  function tick() {
    replayIndex++;
    if (replayIndex>=frames.length-1) pauseReplay();
    else replayTimer=setTimeout(tick,1000/replaySpeed);
    update();
  }
  node("play").addEventListener("click",()=>{
    if (replayIndex===frames.length-1) replayIndex=0;
    replayTimer=setTimeout(tick,1000/replaySpeed);
    update();
  });
  node("pause").addEventListener("click",()=>{pauseReplay();update();});
  node("reset").addEventListener("click",()=>{resetReplay();update();});
  node("replay-position").addEventListener("input",event=>{
    pauseReplay();replayIndex=Number(event.target.value);update();
  });
  node("replay-speed").addEventListener("change",event=>{replaySpeed=Number(event.target.value);});
  update();
}

function paint(canvas, allValues, compact, isPrice, dates=[]) {
  const {width,height}=canvas.getBoundingClientRect();
  if (!width || !height) return;
  const ratio=Math.min(devicePixelRatio || 1, 3);
  canvas.width=Math.round(width*ratio);
  canvas.height=Math.round(height*ratio);
  const ctx=canvas.getContext("2d");
  ctx.scale(ratio,ratio);
  const stride=Math.max(1, Math.ceil(allValues.length/650));
  const indices=allValues.map((_,i)=>i).filter(i=>i%stride===0 || i===allValues.length-1);
  const values=indices.map(i=>allValues[i]);
  let min=Infinity,max=-Infinity;
  for (const value of allValues) {min=Math.min(min,value);max=Math.max(max,value);}
  const padding=(max-min || Math.abs(max)*.001 || 1)*.10;
  min-=padding;max+=padding;
  const left=compact?2:width<380?67:87, right=width-8, top=8, bottom=height-(compact?4:24);
  const x=i=>left+(right-left)*indices[i]/Math.max(1,allValues.length-1);
  const y=v=>bottom-(v-min)/(max-min)*(bottom-top);
  ctx.font="11px ui-monospace,monospace";
  for(let i=0;i<=4;i++){
    const line=top+(bottom-top)*i/4;
    ctx.strokeStyle="#3d2730";
    ctx.setLineDash([4,5]);
    ctx.beginPath();ctx.moveTo(left,line);ctx.lineTo(right,line);ctx.stroke();
    if(!compact){ctx.fillStyle="#c8a7b2";ctx.fillText(isPrice?price(max-(max-min)*i/4):
      "$"+Math.round(max-(max-min)*i/4).toLocaleString("en-US"),1,line+4);}
  }
  ctx.setLineDash([]);
  const path=()=>values.forEach((v,i)=>i?ctx.lineTo(x(i),y(v)):ctx.moveTo(x(i),y(v)));
  const fill=ctx.createLinearGradient(0,top,0,bottom);
  fill.addColorStop(0,"#eb456875");fill.addColorStop(1,"#a8214010");
  ctx.beginPath();path();ctx.lineTo(x(values.length-1),bottom);ctx.lineTo(left,bottom);ctx.closePath();
  ctx.fillStyle=fill;ctx.fill();
  ctx.beginPath();path();ctx.strokeStyle="#ff5d79";ctx.lineWidth=compact?1.7:2.4;ctx.stroke();
  if(!compact){
    ctx.fillStyle="#c8a7b2";
    ctx.fillText(isPrice?date(dates[0]).split(",")[0]:"Start",left,height-3);
    ctx.textAlign="right";
    ctx.fillText(isPrice?date(dates.at(-1)).split(",")[0]:"Latest close",right,height-3);
  }
}

function render() {
  const key=location.hash.slice(1);
  const page=Object.hasOwn(pages,key)?key:"overview";
  const [title,subtitle]=pages[page];
  const stats=account(data.ledger), market=marketList();
  node("title").textContent=title;
  node("subtitle").textContent=subtitle;
  node("breadcrumb").textContent=title.toUpperCase();
  node("mode").textContent=demo?"Demonstration data":data.ledger?.replay?.synthetic?"Synthetic simulation":"Imported files";
  node("demo").hidden=demo;
  for(const link of document.querySelectorAll("[data-page]")){
    if(link.dataset.page===page) link.setAttribute("aria-current","page");
    else link.removeAttribute("aria-current");
  }
  const views={
    overview:()=>renderOverview(stats,market),
    replay:()=>renderReplay(),
    markets:()=>`<div class="grid halves">${pairs.map(pair=>panel(pairName(pair),miniMarket(pair,market[pair],false),"feature")).join("")}</div>`,
    trades:()=>`<section class="panel"><div class="rowhead"><h2>Closed positions</h2><label class="inline">Market <select id="trade-filter">
      ${["all",...pairs].map(pair=>`<option value="${pair}" ${tradeFilter===pair?"selected":""}>${pair==="all"?"All":pairName(pair)}</option>`).join("")}</select></label></div>
      ${tradeTable((stats?.trades ?? []).filter(t=>tradeFilter==="all"||t.pair===tradeFilter),Infinity)}</section>`,
    strategies:()=>renderStrategies(stats),
    research:()=>renderResearch(stats),
    learning:()=>renderLearning(),
    diagnostics:()=>renderDiagnostics(),
    risk:()=>renderRisk(stats),
    decisions:()=>renderDecisions(),
    status:()=>renderStatus(market)
  };
  pauseReplay();
  riskObserver?.disconnect();
  node("view").innerHTML=views[page]();
  node("trade-filter")?.addEventListener("change",event=>{tradeFilter=event.target.value;render();node("trade-filter").focus();});
  for (const [id,apply] of [["learning-model",value=>{learningId=value;}],
    ["diagnostic-strategy",value=>{diagnosticStrategy=value;}],
    ["learning-origin",value=>{outcomeKind=value;}],["learning-strategy",value=>{contextStrategy=value;}]]) {
    node(id)?.addEventListener("change",event=>{apply(event.target.value);render();node(id)?.focus();});
  }
  if(page==="replay") wireReplay(data.ledger?.replay?.frames ?? []);
  const draw=()=>{
    if(node("replay-chart")) refreshReplay(data.ledger.replay.frames);
    const equity=node("equity");
    if(equity)paint(equity,stats.curve.map(item=>item.value),false,false);
    for(const pair of pairs){
      const canvas=node("chart-"+pair);
      if(canvas)paint(canvas,market[pair].map(item=>item.close),page==="overview",true,market[pair].map(item=>item.time));
    }
  };
  riskObserver=new ResizeObserver(draw);
  for(const canvas of node("view").querySelectorAll("canvas"))riskObserver.observe(canvas.parentElement);
  draw();
}

node("import").addEventListener("click",()=>node("files").click());
node("demo").addEventListener("click",()=>{
  resetReplay();data=demonstration();demo=true;loaded={};
  node("notice").textContent="Showing demonstration data. Reimport files to restore your view.";
  render();
  node("import").focus();
});
node("files").addEventListener("change",async event=>{
  const files=[...event.target.files];
  if(!files.length)return;
  node("import").disabled=true;
  node("demo").disabled=true;
  node("notice").textContent="Reading files…";
  const messages=[];
  for(const file of files){
    try{
      const {kind,data:value}=parseImport(file.name,await file.text());
      if(demo){data={};demo=false;}
      if(kind==="ledger") resetReplay();
      if(kind==="learning"){
        data.learning ??= {};
        data.learning[value.model_id]=value;
        learningId=value.model_id;
        outcomeKind=value.outcome_origin ?? "filled";
      } else {
        data[kind]=value;
        loaded[kind]=file.name;
      }
      messages.push("Loaded "+file.name+".");
    }catch(error){messages.push(file.name+": "+error.message);}
  }
  event.target.value="";
  node("import").disabled=false;
  node("demo").disabled=false;
  node("notice").textContent=messages.join(" ");
  render();
});
window.addEventListener("hashchange",render);
render();

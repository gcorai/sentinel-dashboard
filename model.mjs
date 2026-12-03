export const strategies = {trend:"Trend following",breakout:"Breakout",sweep:"Liquidity sweep",gap:"Fair value gap",momentum:"Momentum"};
export const pairs = ["EURUSD", "GBPUSD"];
export const initialBalance = 100000;

const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = Number.isFinite;
const time = value => typeof value === "string" && Number.isFinite(Date.parse(value));
const check = (condition, message) => { if (!condition) throw new Error(message); };
const knownStrategy = key => typeof key === "string" && Object.hasOwn(strategies, key);

function csvRows(text) {
  // SENTINEL exports flat fields. Quoted fields may contain escaped quotes.
  return text.replace(/^\uFEFF/, "").trim().split(/\r?\n/).filter(line => line.trim()).map(line => {
    const pattern = /(?:^|,)(?:"((?:[^"]|"")*)"|([^",]*))(?=,|$)/gy;
    let consumed = 0;
    const fields = Array.from(line.matchAll(pattern), match => {
      consumed = match.index + match[0].length;
      return (match[1]?.replaceAll('""','"') ?? match[2]).trim();
    });
    check(fields.length && consumed === line.length, "Invalid candle CSV row.");
    return fields;
  });
}

function validBar(item) {
  return object(item) && time(item.time) &&
    [item.open,item.high,item.low,item.close,item.spread].every(finite) &&
    item.low > 0 && item.low <= Math.min(item.open,item.close) &&
    Math.max(item.open,item.close) <= item.high && item.spread >= 0 && item.spread < item.low;
}

export function parseImport(fileName, text) {
  if (/\.csv$/i.test(fileName)) {
    const [columns, ...rows] = csvRows(text);
    const keys = ["time","pair","open","high","low","close","spread"];
    check(columns && keys.every(key => columns.includes(key)), "CSV requires SENTINEL candle columns.");
    const candles = Object.fromEntries(pairs.map(pair => [pair, []]));
    const seen = new Set();
    for (const row of rows) {
      check(row.length === columns.length, "CSV contains a malformed row.");
      const item = Object.fromEntries(keys.map((key, i) => {
        const field = row[columns.indexOf(key)];
        return [key, i < 2 ? field : field === "" ? NaN : Number(field)];
      }));
      if (!pairs.includes(item.pair)) continue;
      check(validBar(item), "Invalid candle timestamp or price.");
      const key = item.pair + Date.parse(item.time);
      check(!seen.has(key), "Duplicate pair and candle timestamp.");
      seen.add(key);
      candles[item.pair].push(item);
    }
    check(seen.size, "No EUR/USD or GBP/USD candles in this file.");
    for (const pair of pairs) candles[pair].sort((a,b) => Date.parse(a.time) - Date.parse(b.time));
    return {kind:"candles", data:candles};
  }

  const value = JSON.parse(text);
  if (object(value) && value.kind === "sentinel-backtest-diagnostics") {
    check(value.version === 1 && typeof value.synthetic === "boolean" &&
      object(value.strategies) && Object.keys(strategies).every(key=>{
        const item=value.strategies[key];
        return object(item) && object(item.outcomes_by) &&
          ["pair","direction","session","exit_reason","regime"].every(group=>
            Array.isArray(item.outcomes_by[group]) && item.outcomes_by[group].every(object));
      }) && object(value.rejected) && Array.isArray(value.rejected.strategies) &&
      value.rejected.strategies.every(object) && Array.isArray(value.rejected.reasons) &&
      value.rejected.reasons.every(object) && object(value.portfolio), "Invalid backtest diagnostic report.");
    return {kind:"diagnostics",data:value};
  }
  if (object(value) && value.kind === "sentinel-ml-research") {
    check(value.version === 1 && /^ml-[0-9a-f]{20}$/.test(value.model_id) &&
      typeof value.synthetic === "boolean" && value.status === "research_only" &&
      (value.outcome_origin === undefined || ["filled","counterfactual"].includes(value.outcome_origin)) &&
      object(value.identity) && object(value.model) && object(value.statistics) && object(value.folds) &&
      Array.isArray(value.features) && Array.isArray(value.model.weights) &&
      value.features.length === value.model.weights.length && value.model.weights.every(finite) &&
      Array.isArray(value.comparisons) && value.comparisons.every(item => object(item) && object(item.holdout)) &&
      Array.isArray(value.contexts) && value.contexts.every(object) &&
      Array.isArray(value.validation_candidates) && value.validation_candidates.every(object) &&
      ["train","validation","holdout"].every(key=>object(value.folds[key])),
      "Unsupported or invalid machine-learning research report.");
    return {kind:"learning", data:value};
  }
  if (object(value) && Array.isArray(value.trades) && Array.isArray(value.decisions)) {
    check(finite(value.cash) && finite(value.drawdown) && Array.isArray(value.positions) &&
      object(value.history), "Ledger is missing account, risk or history fields.");
    check(value.trades.every(item => object(item) && finite(item.pnl) && time(item.exit_time) &&
      knownStrategy(item.strategy) && [1,-1].includes(item.direction) && typeof item.pair === "string"),
    "Ledger includes an invalid closed trade.");
    check(value.positions.every(item => object(item) && [item.units,item.entry,item.stop,item.target,item.risk].every(finite) &&
      [1,-1].includes(item.direction) && typeof item.pair === "string"), "Ledger includes an invalid open position.");
    check(value.decisions.every(item => object(item) && typeof item.status === "string" &&
      (item.status !== "rejected" || (Array.isArray(item.reasons) &&
      item.reasons.every(reason => typeof reason === "string") &&
      (!item.counterfactual || finite(item.counterfactual.r))))), "Ledger includes an invalid decision.");
    for (const records of Object.values(value.history)) {
      check(Array.isArray(records) && records.every(validBar), "Ledger includes invalid price bars.");
    }
    if (value.replay !== undefined) validateReplay(value.replay);
    return {kind:"ledger", data:value};
  }
  if (object(value) && object(value.research) && object(value.portfolio) && Array.isArray(value.rules)) {
    check(value.rules.every(item => object(item) && knownStrategy(item.strategy)) &&
      Object.values(value.research).every(entry => object(entry) && object(entry.holdout) &&
      Array.isArray(entry.trials) && entry.trials.every(object)), "Research report has invalid strategy results.");
    return {kind:"report", data:value};
  }
  throw new Error("Choose a SENTINEL ledger JSON, validation, diagnostics or model research report JSON, or candle CSV.");
}

export function validateReplay(replay) {
  check(object(replay) && replay.version === 1 && typeof replay.synthetic === "boolean" &&
    typeof replay.complete === "boolean" && Array.isArray(replay.frames), "Unknown replay format.");
  const baseline = replay.research_baseline;
  check(baseline === undefined || (!replay.synthetic && object(baseline) &&
    finite(baseline.probability) && baseline.probability >= 0 && baseline.probability <= 1 &&
    Number.isInteger(baseline.dates) && baseline.dates > 0 && time(baseline.before) &&
    replay.frames.length && Date.parse(baseline.before) <= Date.parse(replay.frames[0]?.time)),
    "Invalid or forward-looking replay research baseline.");
  let previous = -Infinity;
  for (const frame of replay.frames) {
    check(object(frame) && time(frame.time) && Date.parse(frame.time) > previous &&
      [frame.cash, frame.equity, frame.drawdown].every(finite) &&
      [frame.open_positions, frame.closed_trades, frame.signals].every(value => Number.isInteger(value) && value >= 0) &&
      object(frame.prices) && Object.values(frame.prices).every(value => finite(value) && value > 0) &&
      (frame.spreads === undefined || (object(frame.spreads) &&
        Object.values(frame.spreads).every(value => finite(value) && value >= 0))) &&
      (frame.eligible === undefined || (Array.isArray(frame.eligible) && frame.eligible.every(knownStrategy))),
      "Replay contains an invalid or out-of-order frame.");
    previous = Date.parse(frame.time);
  }
}

export function account(ledger) {
  if (!ledger) return null;
  const trades = [...ledger.trades].sort((a,b) => Date.parse(a.exit_time) - Date.parse(b.exit_time));
  const pnl = trades.reduce((sum, item) => sum + item.pnl, 0);
  let running = initialBalance;
  const curve = [{value:initialBalance, time:null}, ...trades.map(trade => {
    running += trade.pnl;
    return {value:running, time:trade.exit_time};
  })];
  let equity = ledger.cash;
  for (const item of ledger.positions) {
    const bar = ledger.history[item.pair]?.at(-1);
    if (!bar) { equity = null; break; }
    const mark = bar.close - item.direction * (bar.spread / 2 + 0.00002 * bar.open);
    equity += item.direction * (mark - item.entry) * item.units;
  }
  const wins = trades.filter(item => item.pnl > 0).length;
  return {trades,pnl,curve,equity,wins,winRate:trades.length ? wins / trades.length : null,
    exposure:ledger.positions.reduce((sum,item) => sum + item.units * item.entry, 0),
    openRisk:ledger.positions.reduce((sum,item) => sum + item.risk, 0)};
}

export function rejectedStats(ledger) {
  const rejected = ledger?.decisions.filter(item => item.status === "rejected") ?? [];
  const reasons = new Map();
  for (const item of rejected) for (const reason of item.reasons) reasons.set(reason,(reasons.get(reason) ?? 0) + 1);
  const resolved = rejected.filter(item => finite(item.counterfactual?.r));
  return {rejected,reasons:[...reasons].sort((a,b) => b[1] - a[1]),resolved,
    missedWins:resolved.filter(item => item.counterfactual.r > 0).length,
    average:resolved.length ? resolved.reduce((sum,item) => sum + item.counterfactual.r, 0) / resolved.length : null};
}

export function demonstration() {
  const stamp = index => new Date(Date.UTC(2025, 0, 6, index)).toISOString();
  const candles = Object.fromEntries(pairs.map((pair,p) => {
    const base = p ? 1.242 : 1.034;
    const make = index => base + index * (p ? -.00009 : .000072) + Math.sin(index * 1.58) * .00048 + Math.sin(index * .23) * .0011;
    return [pair, Array.from({length:48}, (_,index) => {
      const open = make(index), close = make(index + 1);
      return {pair,time:stamp(index),open,close,high:Math.max(open,close)+.00028,low:Math.min(open,close)-.0003,spread:.00012};
    })];
  }));
  const outcomes = [220,-190,307,-87,510,-210,-185,440,290,190,-247,402,-190,525,-350,315,239,-180,429,-142,157,-188,394,272,-184,425,236,198,-180,247,350,-151,330,241,187,-95,336,201];
  const keys = Object.keys(strategies);
  const trades = outcomes.map((pnl,i) => ({pnl,pair:pairs[i%2],strategy:keys[i%5],direction:i%3 ? 1 : -1,
    exit_time:stamp(i+1),exit_reason:pnl < 0 ? "stop" : "target"}));
  const cash = initialBalance + outcomes.reduce((a,b)=>a+b,0);
  const decisions = Array.from({length:11},(_,index)=>({status:"rejected",pair:pairs[index%2],time:stamp(index*3),
    rule:{strategy:keys[index%5]},reasons:[["execution_cost_too_high","below_strategy_threshold","pair_already_open"][index%3]],
    ...(index<9 ? {counterfactual:{r:index%2 ? 1.3 : -.8}} : {})}));
  const ledger = {cash,peak:cash,drawdown:.0142,cursor:stamp(47),trades,positions:[],decisions,history:candles};
  const research = Object.fromEntries(keys.map((strategy,i)=>[strategy,{trials:Array.from({length:8},()=>({})),
    selected:{threshold:.55,reward:2.2,max_bars:20,lookback:24},
    holdout:{trades:32-i*3,net:822-i*279,expectancy:(822-i*279)/(32-i*3),drawdown:.014+i*.003,days:31-i*2}}]));
  const report = {interval:"H1",validated_through:stamp(47),holdout_start:stamp(7),rules:[{strategy:"trend"}],research,
    portfolio:{trades:33,net:1183.56,expectancy:1183.56/33,drawdown:.021,days:31}};
  return {ledger,report,candles};
}


export function validateMonitor(value) {
  check(object(value) && value.kind === "sentinel-paper-monitor" && value.version === 1 &&
    value.mode === "paper" && value.execution_policy === "validated_rules_only" &&
    (value.synthetic === undefined || (typeof value.synthetic === "boolean" && time(value.published_at))) &&
    (value.historical_replay === undefined || (typeof value.historical_replay === "boolean" &&
      (!value.historical_replay || (!value.synthetic && time(value.published_at))))) &&
    object(value.health) && time(value.health.heartbeat_at) &&
    ["ready","market_closed","degraded","stopped"].includes(value.health.status) &&
    Array.isArray(value.eligible_strategies) && value.eligible_strategies.every(knownStrategy) &&
    (value.ledger_cursor === null || time(value.ledger_cursor)), "Invalid private paper monitor snapshot.");
  const validRow = row => object(row) && Number.isInteger(row.trades) && row.trades >= 0 &&
    finite(row.net) && (row.win_rate === null || (finite(row.win_rate) && row.win_rate >= 0 && row.win_rate <= 1));
  const payload = value.performance;
  check(payload === null || (validRow(payload) &&
    [payload.cash,payload.equity,payload.drawdown].every(finite) &&
    [payload.open_positions,payload.pending_signals].every(number=>Number.isInteger(number) && number>=0) &&
    object(payload.strategies) && Object.keys(strategies).every(key=>validRow(payload.strategies[key]))),
    "Invalid private paper performance snapshot.");
  return value;
}

// A recorded final ledger may contain information from after the playback cursor.
export function replayDetails(ledger, frame) {
  const at = Date.parse(frame.time);
  const decisions = ledger.decisions.slice(0, frame.signals).slice(-12).reverse().map(item => ({
    ...item,
    status: Date.parse(item.evaluated_at) <= at ? item.status : "pending",
    reasons: Date.parse(item.evaluated_at) <= at ? item.reasons ?? [] : [],
  }));
  const positions = [...ledger.positions, ...ledger.trades].filter(item =>
    Date.parse(item.entry_time) <= at && (!item.exit_time || Date.parse(item.exit_time) > at));
  return {decisions, positions};
}

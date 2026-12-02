// The launch radar's model and board builder.
//
// One sealed DefiLlama snapshot goes in; one ranked board of pre-token protocols comes out. The board
// covers every watchlist slug (the floor, never the ceiling) and adds the pre-token protocols below
// the floor that are still plausible launch candidates.
//
// Implied value follows from the snapshot's own figures:
//
//   category multiple  the median market-cap / TVL ratio of the snapshot's live-token protocols in
//                      the same category, shrunk toward the global median when a category has few
//                      comparables, then multiplied by a launch discount (a pre-token protocol has
//                      not priced its token yet).
//   growth             the seven-day TVL change, clamped, with a modest weight.
//   maturity           the time since DefiLlama began tracking the protocol, the best record of how
//                      long it has run without a token.
//   reach              a small multi-chain factor, because the same TVL touches more users on more chains.
//   data quality       a small penalty when the snapshot has no seven-day change or no listing date.
//
// No protocol name is special-cased: one function scores every row. The category table is built at
// run time from the live-token records in the same snapshot, and the dashboard shows that table.

/** The ten fields the sealed snapshot carries for one protocol. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** One category's live-token comparables and the multiple the model applies to pre-token TVL. */
export interface CategoryComp {
  category: string;
  /** How many live-token protocols in this category had a usable market cap and TVL. */
  members: number;
  /** The median market-cap / TVL ratio of those members; null when there is no comparable. */
  median_ratio: number | null;
  /** The median after shrinking it toward the global median. */
  shrunk_ratio: number;
  /** The multiple the model applies: the shrunk ratio times the launch discount, within its caps. */
  applied_multiple: number;
  /** "comps" when live comparables set the number, "prior" when the global median did. */
  source: 'comps' | 'prior';
}

/** The constants the dashboard states and the reader can check. */
export interface ModelConstants {
  launch_discount: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  chain_step: number;
  chain_cap: number;
  missing_growth: number;
  missing_age: number;
  comp_prior: number;
  multiple_floor: number;
  multiple_cap: number;
}

/** The model's constants. They are stated on the page, not hidden in the build. */
export const MODEL: ModelConstants = {
  launch_discount: 0.6,
  growth_weight: 0.35,
  growth_floor: -45,
  growth_cap: 90,
  maturity_floor: 0.62,
  maturity_range: 0.38,
  maturity_days: 1460,
  unknown_age_days: 540,
  chain_step: 0.02,
  chain_cap: 8,
  missing_growth: 0.93,
  missing_age: 0.92,
  comp_prior: 20,
  multiple_floor: 0.05,
  multiple_cap: 0.6,
};

/** The model's version label, shown in the header and the detail drawer. */
export const MODEL_VERSION = 'launch-radar/1.2';

/** A farm step: the action, its cost and its time. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json. Extra fields are allowed by the gate and let the page explain the number. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  watchlist: boolean;
  below_floor: boolean;
  age_days: number | null;
  implied_value_usd: number;
  model: {
    category_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    chain_multiplier: number;
    data_multiplier: number;
    comp_members: number;
  };
  farm_steps: string[];
}

/** One row of the dashboard's compact board data. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  watchlist: boolean;
  below_floor: boolean;
  category_multiple: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  chain_multiplier: number;
  data_multiplier: number;
  comp_members: number;
  capital_usd: number;
  hold_days: number;
  weekly_actions: number;
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so its market cap is a fact, not an estimate. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  change_7d: number | null;
  ratio: number;
}

/** Everything the dashboard renders. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  global_median: number;
  comps: CategoryComp[];
  summary: {
    watchlist_size: number;
    board_size: number;
    below_floor: number;
    above_floor: number;
    live_size: number;
    pre_token_size: number;
    set_aside: number;
    total_tvl_usd: number;
    median_implied_usd: number;
    top_implied_usd: number;
  };
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** The median of a non-empty list, or null for an empty one. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Whole days from the listing date to the snapshot date; null when either is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** Names that say they are a wrapped or staked product of something else. */
const PRODUCT_NAME = /\b(wrapped|staked|staking)\b/i;
/** Exchange prefixes from the watchlist rule. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
/** Categories whose TVL is a bridge, a staking product, a restaked product or an exchange, not a launch. */
const PRODUCT_CATEGORY = new Set([
  'CEX',
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
]);

/**
 * Whether a pre-token protocol is a plausible launch candidate rather than a wrapped, staked,
 * bridged or exchange product. The watchlist rule is the floor; this is a wider, same-shape filter
 * applied below it too. It uses categories, names and record shape, never a list of slugs.
 */
export function isCandidate(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (PRODUCT_CATEGORY.has(p.category ?? '')) return false;
  if (VERSIONED.test(p.name)) return false;
  if (PRODUCT_NAME.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

/** Build the category table from the snapshot's live-token protocols. */
export function buildComps(snapshot: Snapshot, model: ModelConstants = MODEL): CategoryComp[] {
  const live = snapshot.protocols.filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const allRatios = live.map((p) => p.mcap_usd! / p.tvl_usd);
  const globalMedian = median(allRatios) ?? 0.22;
  const byCategory = new Map<string, number[]>();
  for (const p of live) {
    const key = p.category ?? 'Other';
    const list = byCategory.get(key);
    if (list === undefined) byCategory.set(key, [p.mcap_usd! / p.tvl_usd]);
    else list.push(p.mcap_usd! / p.tvl_usd);
  }
  const categories = new Set<string>();
  for (const p of snapshot.protocols) if (isCandidate(p)) categories.add(p.category ?? 'Other');
  const out: CategoryComp[] = [];
  for (const category of [...categories].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    const ratios = byCategory.get(category) ?? [];
    const med = median(ratios);
    const shrunk = med === null ? globalMedian : (ratios.length * med + model.comp_prior * globalMedian) / (ratios.length + model.comp_prior);
    out.push({
      category,
      members: ratios.length,
      median_ratio: med === null ? null : round4(med),
      shrunk_ratio: round4(shrunk),
      applied_multiple: round4(clamp(shrunk * model.launch_discount, model.multiple_floor, model.multiple_cap)),
      source: ratios.length === 0 ? 'prior' : 'comps',
    });
  }
  return out;
}

/** The three (or five) multipliers and the implied value one protocol gets under `model`. */
export function impliedValue(
  p: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  comps: Map<string, CategoryComp>,
): { implied: number; categoryMult: number; growthPct: number; growthMult: number; maturityMult: number; chainMult: number; dataMult: number; age: number | null; members: number } {
  const age = ageDays(asOf, p.listed_at);
  const comp = comps.get(p.category ?? 'Other');
  const categoryMult = comp?.applied_multiple ?? model.multiple_floor;
  const rawGrowth = finite(p.change_7d, 0);
  const growthPct = clamp(rawGrowth, model.growth_floor, model.growth_cap);
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (clamp(ageForModel, 0, model.maturity_days) / model.maturity_days) * model.maturity_range;
  const chainMult = 1 + Math.min(p.chains.length, model.chain_cap) * model.chain_step;
  const dataMult = (p.change_7d === null ? model.missing_growth : 1) * (p.listed_at === null ? model.missing_age : 1);
  const implied = Math.max(1, Math.round(p.tvl_usd * categoryMult * growthMult * maturityMult * chainMult * dataMult));
  return { implied, categoryMult, growthPct, growthMult, maturityMult, chainMult, dataMult, age, members: comp?.members ?? 0 };
}

/** How much capital one farm position needs, from the protocol's own TVL. */
export function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 500;
  if (p.tvl_usd >= 1_000_000_000) return 250;
  if (p.tvl_usd >= 250_000_000) return 150;
  if (p.tvl_usd >= 75_000_000) return 100;
  if (p.tvl_usd >= 25_000_000) return 75;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols need a longer qualifying window. */
export function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 90;
  if (age < 365) return 60;
  if (age < 730) return 45;
  return 30;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** A fill-in blueprint for one category of farm plan. */
interface Blueprint {
  onboard: string;
  onboardCost: string;
  onboardTime: string;
  enter: string;
  enterCost: string;
  enterTime: string;
  weekly: string;
  claim: string;
  risk: string;
}

const BLUEPRINTS: Record<string, Blueprint> = {
  lending: {
    onboard: 'Read {name}\'s risk page on {chain}, check the contract address from its own app, and confirm the collateral factors and withdrawal limits before you sign.',
    onboardCost: 'no capital, about $3 of gas for a test transaction',
    onboardTime: '20 minutes',
    enter: 'Supply ${capital} of USDC to {name} on {chain}, then borrow no more than 25% of it in a second asset so the position is a real lending position and not only a deposit.',
    enterCost: '${capital} of capital and about $8 of gas',
    enterTime: '20 minutes',
    weekly: 'Check {name}\'s utilisation and liquidation threshold each week; repay or add collateral if the health factor falls below 1.8.',
    claim: 'Open {name}\'s own rewards or points page and claim only there; never connect a wallet to a link sent by a stranger.',
    risk: 'Exit if {name}\'s TVL falls by a third in a week or the oracle for your collateral is paused.',
  },
  dex: {
    onboard: 'Read {name}\'s pool page on {chain}, pick the deepest USDC pair, and check the fee tier, the impermanent-loss range and the withdrawal rule before you sign.',
    onboardCost: 'no capital, about $3 of gas for a test swap',
    onboardTime: '25 minutes',
    enter: 'Provide ${capital} of liquidity to {name}\'s deepest USDC pair on {chain} at a 50/50 weight; keep the LP receipt and note the pool id.',
    enterCost: '${capital} of capital and about $10 of gas',
    enterTime: '25 minutes',
    weekly: 'Check {name}\'s pool volume, fee accrual and range each week; rebalance only when the position is out of range or fees stop covering gas.',
    claim: 'Claim {name}\'s farm rewards from its own app, and check the emissions schedule before you compound anything.',
    risk: 'Exit if {name}\'s pool TVL halves in a week or the pair\'s price moves more than 30% outside your range.',
  },
  yield: {
    onboard: 'Read {name}\'s strategy page on {chain}, confirm the vault contract, the management fee, the lock-up and the withdrawal queue before you sign.',
    onboardCost: 'no capital, about $3 of gas for a test deposit',
    onboardTime: '20 minutes',
    enter: 'Deposit ${capital} of USDC into {name}\'s flagship yield vault on {chain}; keep the vault shares in the same wallet and record the entry price.',
    enterCost: '${capital} of capital and about $7 of gas',
    enterTime: '15 minutes',
    weekly: 'Compare {name}\'s net APY after fees with its own record each week; move only if the strategy changes or the APY falls below its stated floor.',
    claim: 'Check {name}\'s app for a points or rewards page and claim only from that page; keep the transaction hash with your log.',
    risk: 'Exit if {name}\'s vault loses more than 5% of its share price or the strategy is changed without notice.',
  },
  curator: {
    onboard: 'Read {name}\'s vault mandate on {chain}, check the curator fee, the lock-up and the listed collateral, and confirm the vault address from the curator\'s own page.',
    onboardCost: 'no capital, about $3 of gas for a test deposit',
    onboardTime: '30 minutes',
    enter: 'Deposit ${capital} of USDC into one {name} vault on {chain} whose collateral you can name; keep the vault shares and record the curator and the vault id.',
    enterCost: '${capital} of capital and about $8 of gas',
    enterTime: '20 minutes',
    weekly: 'Check {name}\'s allocation, curator fee and drawdown each week; move to another vault only if the mandate changes or the drawdown limit is breached.',
    claim: 'Look for {name}\'s own points or token page and claim only there; a curator never needs your seed phrase to reward you.',
    risk: 'Exit if {name}\'s vault drawdown passes 10% or the curator changes the collateral set without a notice.',
  },
  rwa: {
    onboard: 'Complete {name}\'s onboarding on {chain}: read the subscription terms, finish the identity check if it asks for one, and confirm the asset, the issuer and the redemption window.',
    onboardCost: 'no capital; identity checks are free, allow $5 of gas for the first transaction',
    onboardTime: '1 to 3 days for the identity check, 20 minutes to read the terms',
    enter: 'Subscribe ${capital} to {name}\'s yield asset on {chain}; keep the subscription documents, the asset id and the issuer\'s redemption contact.',
    enterCost: '${capital} of capital and about $10 of gas',
    enterTime: '30 minutes after onboarding',
    weekly: 'Check {name}\'s collateral, issuer updates and redemption window each week; keep enough liquidity outside the position for a 30-day exit.',
    claim: 'Check {name}\'s issuer page for distributions and claim only from the issuer\'s own portal; never pay a third party to release a subscription.',
    risk: 'Exit if the issuer misses a redemption window or the asset\'s collateral report is late by more than a month.',
  },
  basis: {
    onboard: 'Read {name}\'s strategy page on {chain}, confirm the venues it uses, the collateral it accepts and the funding terms before you sign.',
    onboardCost: 'no capital, about $3 of gas for a test deposit',
    onboardTime: '25 minutes',
    enter: 'Deposit ${capital} of USDC into {name}\'s basis strategy on {chain}; keep the receipt and record the spot and futures legs it reports.',
    enterCost: '${capital} of capital and about $10 of gas',
    enterTime: '20 minutes',
    weekly: 'Check {name}\'s funding rate, collateral ratio and venue exposure each week; exit if the basis inverts for two weeks or a venue is paused.',
    claim: 'Check {name}\'s own app for points or a token page and claim only from that page; keep the transaction hash in your log.',
    risk: 'Exit if {name}\'s reported collateral ratio falls below 120% or one of its venues stops withdrawals.',
  },
  perps: {
    onboard: 'Read {name}\'s margin and liquidation rules on {chain}, check the contract address and the oracle it uses, and decide your maximum loss before you deposit.',
    onboardCost: 'no capital, about $3 of gas for a test deposit',
    onboardTime: '20 minutes',
    enter: 'Deposit ${capital} of USDC as margin on {name} on {chain}; open one small hedged perpetual position and keep effective leverage below 2x.',
    enterCost: '${capital} of margin and about $10 of gas',
    enterTime: '20 minutes',
    weekly: 'Check {name}\'s funding, margin ratio and oracle each week; reduce the position if the margin ratio falls below 200%.',
    claim: 'Check {name}\'s app for a points or rewards page and claim only there; never share a signed message that can move your margin.',
    risk: 'Exit if {name}\'s insurance fund is drawn down or the oracle price deviates more than 2% from the spot venues.',
  },
  chain: {
    onboard: 'Read {name}\'s bridge and app pages, confirm the chain id and the official bridge address, and test the route with a small amount before moving the full position.',
    onboardCost: 'about $5 of gas for the test route',
    onboardTime: '25 minutes',
    enter: 'Bridge ${capital} of USDC to {chain} through {name}\'s official route, then use the funds in the chain\'s main lending or DEX app so the position is productive.',
    enterCost: '${capital} of capital, about $12 of gas and the bridge fee',
    enterTime: '30 minutes',
    weekly: 'Check {name}\'s bridge status, the chain\'s sequencer and your app position each week; keep a route back to a major chain open.',
    claim: 'Check {name}\'s own app for a points or token page and claim only from that page; a bridge never asks for a seed phrase.',
    risk: 'Exit if {name}\'s bridge is paused for more than a day or the chain\'s sequencer misses more than an hour of blocks.',
  },
  staking: {
    onboard: 'Read {name}\'s staking page on {chain}, confirm the validator or operator set, the unbonding period and the slashing terms before you sign.',
    onboardCost: 'no capital, about $3 of gas for a test delegation',
    onboardTime: '20 minutes',
    enter: 'Stake ${capital} of {chain}\'s native staking asset through {name}; keep the receipt token, the validator list and the unbonding dates in your log.',
    enterCost: '${capital} of capital and about $8 of gas',
    enterTime: '20 minutes',
    weekly: 'Check {name}\'s validator performance and your receipt token\'s peg each week; redelegate if a validator misses more than two epochs.',
    claim: 'Check {name}\'s app for staking rewards or a points page and claim only from that app; never send the receipt token to a stranger.',
    risk: 'Exit if {name}\'s receipt token trades more than 2% below its redemption value or a validator is slashed.',
  },
  insurance: {
    onboard: 'Read {name}\'s cover terms on {chain}, check what is covered, the waiting period and the claims process, and confirm the policy contract.',
    onboardCost: 'no capital, about $3 of gas for a quote',
    onboardTime: '20 minutes',
    enter: 'Buy ${capital} of cover from {name} on {chain} for the asset or protocol you actually hold; keep the policy id and the expiry date.',
    enterCost: '${capital} of premium and about $8 of gas',
    enterTime: '15 minutes',
    weekly: 'Check {name}\'s capacity, the covered protocol\'s TVL and the policy expiry each week; renew only if the cover still matches your position.',
    claim: 'File any claim through {name}\'s own claims page and keep every document; never pay a wallet to process a claim.',
    risk: 'Exit if {name}\'s capacity falls below your policy size or the covered protocol\'s TVL halves in a week.',
  },
  governance: {
    onboard: 'Read {name}\'s governance page on {chain}, check the lock-up, the voting power and the reward rules, and confirm the contract address before you sign.',
    onboardCost: 'no capital, about $3 of gas for a test vote',
    onboardTime: '20 minutes',
    enter: 'Lock ${capital} in {name}\'s governance or incentive program on {chain}; keep the receipt and record the unlock date and the voting address.',
    enterCost: '${capital} of capital and about $8 of gas',
    enterTime: '20 minutes',
    weekly: 'Vote on at least one proposal each epoch and check {name}\'s reward accrual; keep the vote history with your log.',
    claim: 'Check {name}\'s governance page for rewards and claim only there; never delegate to an address you cannot name.',
    risk: 'Exit if {name}\'s governance changes the unlock rule or the reward budget is cut by more than half.',
  },
  payments: {
    onboard: 'Read {name}\'s payment or card terms on {chain}, check the settlement asset, the fee and the refund process, and confirm the merchant contract.',
    onboardCost: 'no capital, about $3 of gas for a test settlement',
    onboardTime: '25 minutes',
    enter: 'Route ${capital} of real payment volume through {name} on {chain}; keep the invoices, the settlement records and the merchant id.',
    enterCost: '${capital} of working capital and about $8 of gas',
    enterTime: '30 minutes',
    weekly: 'Reconcile {name}\'s settlements each week and check the fee against the quote; move volume elsewhere if the fee rises by more than a fifth.',
    claim: 'Check {name}\'s merchant portal for rewards or a token page and claim only there; never share the merchant secret.',
    risk: 'Exit if {name}\'s settlement is late by more than two business days or a refund is refused without a reason.',
  },
  default: {
    onboard: 'Read {name}\'s documentation on {chain}, confirm the contract address from its own app, and check the fee, the lock-up and the withdrawal rule before you sign.',
    onboardCost: 'no capital, about $3 of gas for a test transaction',
    onboardTime: '20 minutes',
    enter: 'Deposit ${capital} of USDC into {name} on {chain}; keep the receipt token and record the contract, the amount and the entry date.',
    enterCost: '${capital} of capital and about $8 of gas',
    enterTime: '20 minutes',
    weekly: 'Make one qualifying action each week on {name}, such as a deposit, a claim or a vote, and keep the transaction hash.',
    claim: 'Check {name}\'s own app for a points or token page and claim only from that page; never pay to unlock a reward.',
    risk: 'Exit if {name}\'s TVL falls by a third in a week or its withdrawal queue takes more than three days.',
  },
};

/** The blueprint key for a DefiLlama category. */
function blueprintKey(category: string | null): string {
  const c = (category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral market')) return 'lending';
  if (c.includes('dex') || c.includes('liquidity manager') || c.includes('leveraged farm')) return 'dex';
  if (c.includes('yield') || c.includes('farm') || c.includes('index')) return 'yield';
  if (c.includes('curator') || c.includes('allocator')) return 'curator';
  if (c.includes('rwa') || c.includes('stablecoin') || c.includes('otc') || c.includes('dual-token')) return 'rwa';
  if (c.includes('basis') || c.includes('interest rate')) return 'basis';
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('prediction')) return 'perps';
  if (c.includes('chain') || c.includes('cedefi') || c.includes('crypto card')) return 'chain';
  if (c.includes('staking') || c.includes('restak') || c.includes('anchor btc') || c.includes('decentralized btc')) return 'staking';
  if (c.includes('insurance')) return 'insurance';
  if (c.includes('governance') || c.includes('incentive')) return 'governance';
  if (c.includes('payment')) return 'payments';
  return 'default';
}

/** Fill a blueprint's placeholders with this protocol's own figures. */
function fill(text: string, p: SnapshotProtocol, chain: string, capital: number): string {
  return text.replace(/\{name\}/g, p.name).replace(/\{chain\}/g, chain).replace(/\$\{capital\}/g, `$${capital}`);
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/**
 * A protocol's farm plan: eight steps, each an action with a cost and a time. The plan is derived
 * from the protocol's own record (category, chains, TVL, age), never from a hand-written list of
 * names. The category chooses the action; the figures choose the size and the hold.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const weekly = Math.max(4, Math.min(12, Math.ceil(hold / 7)));
  const b = BLUEPRINTS[blueprintKey(p.category)] ?? BLUEPRINTS.default!;
  return [
    {
      text: fill('Create a fresh wallet for this {name} position on {chain}, fund it with ${capital} plus $15 for gas, and store the seed phrase offline.', p, chain, capital),
      cost: `$${capital} of capital and about $15 of gas`,
      time: '15 minutes',
    },
    {
      text: fill(b.onboard, p, chain, capital),
      cost: fill(b.onboardCost, p, chain, capital),
      time: b.onboardTime,
    },
    {
      text: fill(b.enter, p, chain, capital),
      cost: fill(b.enterCost, p, chain, capital),
      time: b.enterTime,
    },
    {
      text: fill(b.weekly, p, chain, capital),
      cost: 'about $2 to $5 of gas a week',
      time: '15 minutes a week',
    },
    {
      text: fill(`Keep the position open for ${hold} days and complete about ${weekly} weekly check-ins, so the activity spans more than one snapshot.`, p, chain, capital),
      cost: `the $${capital} stays at work in the position`,
      time: `${hold} days`,
    },
    {
      text: fill(b.risk, p, chain, capital),
      cost: 'no cost to set the rule; the exit costs gas',
      time: '5 minutes a week',
    },
    {
      text: fill(b.claim, p, chain, capital),
      cost: 'no fee to check; never pay to claim',
      time: '10 minutes',
    },
    {
      text: fill('Write the wallet, the contract, every transaction hash and the exit date in a farm log, and review {name}\'s risk page before you withdraw.', p, chain, capital),
      cost: 'nothing but the log',
      time: '10 minutes',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's comparison view. */
export function liveRows(snapshot: Snapshot, limit = 60): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, limit)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      change_7d: p.change_7d,
      ratio: p.tvl_usd > 0 ? round4(p.mcap_usd! / p.tvl_usd) : 0,
    }));
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL, compsList?: CategoryComp[]): { board: BoardRow[]; radar: RadarData } {
  const comps = compsList ?? buildComps(snapshot, model);
  const compIndex = new Map(comps.map((c) => [c.category, c]));
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every plausible pre-token candidate, above and below the floor.
  for (const p of snapshot.protocols) if (isCandidate(p)) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => {
    const v = impliedValue(p, snapshot.as_of, model, compIndex);
    return { p, ...v };
  });
  scored.sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  const board: BoardRow[] = scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    watchlist: snapshot.watchlist.includes(s.p.slug),
    below_floor: s.p.tvl_usd < snapshot.floor_usd,
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      category_multiple: s.categoryMult,
      growth_pct: round4(s.growthPct),
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      chain_multiplier: round4(s.chainMult),
      data_multiplier: round4(s.dataMult),
      comp_members: s.members,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));

  const rows: RadarRow[] = board.map((r) => {
    const steps = farmSteps(index.get(r.slug)!, r.age_days);
    return {
      rank: r.rank,
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      listed_at: r.listed_at,
      age_days: r.age_days,
      implied_value_usd: r.implied_value_usd,
      watchlist: r.watchlist,
      below_floor: r.below_floor,
      category_multiple: r.model.category_multiple,
      growth_multiplier: r.model.growth_multiplier,
      maturity_multiplier: r.model.maturity_multiplier,
      chain_multiplier: r.model.chain_multiplier,
      data_multiplier: r.model.data_multiplier,
      comp_members: r.model.comp_members,
      capital_usd: capitalFor(index.get(r.slug)!),
      hold_days: holdDaysFor(r.age_days),
      weekly_actions: Math.max(4, Math.min(12, Math.ceil(holdDaysFor(r.age_days) / 7))),
      farm_steps: r.farm_steps,
    };
  });

  const live = liveRows(snapshot);
  const allPre = snapshot.protocols.filter(isPreToken).length;
  const implied = board.map((r) => r.implied_value_usd).sort((a, b) => a - b);
  const globalMedian = median(snapshot.protocols.filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0).map((p) => p.mcap_usd! / p.tvl_usd)) ?? 0.22;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    global_median: round4(globalMedian),
    comps,
    summary: {
      watchlist_size: snapshot.watchlist.length,
      board_size: board.length,
      below_floor: board.filter((r) => r.below_floor).length,
      above_floor: board.filter((r) => !r.below_floor).length,
      live_size: live.length,
      pre_token_size: allPre,
      set_aside: allPre - board.length,
      total_tvl_usd: board.reduce((n, r) => n + r.tvl_usd, 0),
      median_implied_usd: implied.length === 0 ? 0 : implied[Math.floor(implied.length / 2)]!,
      top_implied_usd: board[0]?.implied_value_usd ?? 0,
    },
    rows,
    live,
  };
  return { board, radar };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  return buildBoard(snapshot, model);
}

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100) return `the board holds ${board.length} rows, under the gate's 100`;
  if (board.length > 4000) return `the board holds ${board.length} rows, over the gate's 4,000`;
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const seen = new Set<string>();
  for (const r of board) {
    if (seen.has(r.slug)) return `${r.slug} appears twice`;
    seen.add(r.slug);
    if (!Number.isSafeInteger(r.rank) || r.rank <= 0) return `${r.slug} has rank ${r.rank}`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (r.implied_value_usd > 100_000_000_000_000) return `${r.slug} has an implied value over the gate's cap`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a farm step of ${s.trim().length} characters`;
  }
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

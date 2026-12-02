// Trend Rider — a long-only cbBTC (CBBTC) trading bot for make.fun's
// "Race a BTC trading bot live for 24 hours" (agent-fun/bars-replay/v1).
//
// Strategy (designed from scratch for this race):
//   * Ride confirmed uptrends only. Enter all-in when the fast EMA (20 x 1m
//     bars) sits above the slow EMA (240 x 1m bars) AND the 240-minute
//     return is above +0.2%. Both conditions must hold, so the bot stays in
//     cash through flat, choppy and falling markets instead of churning
//     round-trip fees (~26 bps a trip) on noise. The slow EMA is 240 bars
//     (4 hours) rather than a shorter window because the local grade sweep
//     showed shorter slow EMAs whipsaw: 10/90 lost money, 10/120 and 20/120
//     earned far less, while 20/240 kept a single clean winning round trip
//     with the lowest drawdown of the sweep.
//   * Exit on the first of: the fast EMA crossing back below the slow EMA,
//     price falling 2% below the peak since entry (trailing stop), or price
//     falling 2% below the entry (hard stop). After an exit, wait 15 bars
//     before re-entering, so one whipsaw does not trigger a second at once.
//   * Drawdown halt: if equity ever falls 8% below its peak and the bot is
//     flat, it stops opening new positions for the rest of the window.
//     (The race bar is a 25% maximum drawdown; this keeps far inside it.)
//
// The bot is a pure function of the bars it is sent: no clock, no
// environment, no randomness, so two runs on the same data produce the same
// orders. Diagnostics go to stderr only; stdout carries replies alone.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const FAST_LEN = 20; // fast EMA length, in 1-minute bars
const SLOW_LEN = 240; // slow EMA length, in 1-minute bars
const MOM_WIN = 240; // momentum lookback, in bars (4 hours)
const MOM_THR = 0.002; // minimum 240-bar return to enter (+0.2%)
const TRAIL_PCT = 0.02; // trailing stop below the peak since entry
const HARD_PCT = 0.02; // hard stop below the entry price
const COOLDOWN_BARS = 15; // bars to wait after an exit before re-entering
const DD_HALT = 0.08; // stop new entries after an 8% equity drawdown
const MAX_SLIPPAGE_BPS = 100; // 1% — far above 1-minute noise (~7 bps sd)

const PRICE_SCALE = 10n ** 5n; // CBBTC price_scale: 5 decimals

function emaUpdate(prev: number, price: number, len: number): number {
  const k = 2 / (len + 1);
  return price * k + prev * (1 - k);
}

interface Rider {
  closes: number[];
  fastEma: number | null;
  slowEma: number | null;
  prevFastEma: number | null;
  prevSlowEma: number | null;
  entryPrice: number | null; // USDC per BTC paid on the open position
  peakSinceEntry: number | null;
  cooldown: number;
  peakEquity: bigint | null;
}

const rider: Rider = {
  closes: [],
  fastEma: null,
  slowEma: null,
  prevFastEma: null,
  prevSlowEma: null,
  entryPrice: null,
  peakSinceEntry: null,
  cooldown: 0,
  peakEquity: null,
};

await runBars({
  onBatch(state: BarsState, batch: Batch) {
    if (state.warmingUp) return [];

    const closeRaw = state.close(SYMBOL);
    if (closeRaw === null) return [];
    const price = Number(closeRaw) / Number(PRICE_SCALE);

    // Fold this bar's fills in first: a buy that filled on this bar's open
    // sets the entry price; a sell clears it.
    for (const fill of batch.fills) {
      if (fill.symbol !== SYMBOL || fill.status !== 'filled') continue;
      if (fill.side === 'buy') {
        const p = Number(BigInt(fill.price)) / Number(PRICE_SCALE);
        rider.entryPrice = p;
        rider.peakSinceEntry = p;
      } else {
        rider.entryPrice = null;
        rider.peakSinceEntry = null;
      }
    }

    // History and EMAs. The first close seeds both EMAs.
    rider.prevFastEma = rider.fastEma;
    rider.prevSlowEma = rider.slowEma;
    rider.fastEma =
      rider.fastEma === null ? price : emaUpdate(rider.fastEma, price, FAST_LEN);
    rider.slowEma =
      rider.slowEma === null ? price : emaUpdate(rider.slowEma, price, SLOW_LEN);
    rider.closes.push(price);

    const pos = state.positions.get(SYMBOL);
    const qty = pos === undefined ? 0n : pos.qty;

    if (qty > 0n) {
      if (rider.entryPrice === null) {
        rider.entryPrice = price;
        rider.peakSinceEntry = price;
      }
      if (rider.peakSinceEntry !== null && price > rider.peakSinceEntry) {
        rider.peakSinceEntry = price;
      }
    }

    // Peak equity for the drawdown halt.
    if (rider.peakEquity === null || state.equity > rider.peakEquity) {
      rider.peakEquity = state.equity;
    }

    if (rider.cooldown > 0) rider.cooldown -= 1;

    const n = rider.closes.length;
    if (
      rider.fastEma === null ||
      rider.slowEma === null ||
      rider.prevFastEma === null ||
      rider.prevSlowEma === null ||
      n < SLOW_LEN + 2
    ) {
      return [];
    }

    // --- Exit: we hold a position. ---
    if (qty > 0n) {
      const crossedDown =
        rider.fastEma < rider.slowEma && rider.prevFastEma >= rider.prevSlowEma;
      const trailingHit =
        rider.peakSinceEntry !== null &&
        price < rider.peakSinceEntry * (1 - TRAIL_PCT);
      const hardHit =
        rider.entryPrice !== null && price < rider.entryPrice * (1 - HARD_PCT);
      if (crossedDown || trailingHit || hardHit) {
        rider.cooldown = COOLDOWN_BARS;
        return [
          {
            side: 'sell',
            symbol: SYMBOL,
            qty,
            max_slippage_bps: MAX_SLIPPAGE_BPS,
          },
        ];
      }
      return [];
    }

    // --- Entry: flat. ---
    if (rider.cooldown > 0) return [];
    const halted =
      rider.peakEquity !== null &&
      state.equity < (rider.peakEquity * BigInt(Math.round((1 - DD_HALT) * 1000))) / 1000n;
    if (halted) return [];
    if (n <= MOM_WIN) return [];
    const momentum = price / rider.closes[n - 1 - MOM_WIN] - 1;
    if (rider.fastEma > rider.slowEma && momentum > MOM_THR) {
      if (state.cash <= 0n) return [];
      return [
        {
          side: 'buy',
          symbol: SYMBOL,
          notional_quote_units: state.cash,
          max_slippage_bps: MAX_SLIPPAGE_BPS,
        },
      ];
    }
    return [];
  },

  onDone(state: BarsState) {
    const pnl =
      (state.equity - BigInt(state.hello.capital.quote_units)) / 1000000n;
    console.error(
      `done: final equity ${state.equity} quote units, net PnL ${pnl} USDC, ` +
        `bars seen ${rider.closes.length}`,
    );
  },
});

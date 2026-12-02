# btc-race-24h-20261201-1800

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/breket29/btc-race-24h-20261201-1800/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/breket29/btc-race-24h-20261201-1800/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

Trend Rider: a long-only cbBTC (CBBTC) trading bot for make.fun's "Race a BTC trading bot live for 24 hours" bounty. It trades $1,000 of paper money against real on-chain cbBTC prices, one 1-minute bar at a time.

## Strategy

Ride confirmed uptrends only, and stay in cash the rest of the time:

- **Enter all-in** when the fast EMA (20 x 1-minute bars) is above the slow EMA (240 x 1-minute bars) **and** the 240-minute return is above +0.2%. Both conditions must hold, so the bot does not churn round-trip fees (~26 bps a trip) on flat or noisy markets.
- **Exit** on the first of: the fast EMA crossing back below the slow EMA, price falling 2% below the peak since entry (trailing stop), or price falling 2% below the entry price (hard stop). After an exit it waits 15 bars before re-entering.
- **Drawdown halt:** if equity ever falls 8% below its peak while flat, the bot stops opening new positions for the rest of the window (the race bar is a 25% maximum drawdown).

The bot is a pure function of the bars it is sent: no clock, no environment, no randomness, so two runs on the same data produce the same orders.

## Local dev-window result

Graded locally with the kit's own grader (`node cli/makefun.mjs grade-local`):

- Net PnL: **+$26.46 USDC** on the 24-hour dev window (buy-and-hold on the same window: +$25.70 after costs) — passes the dev gate (net PnL above $0).
- Trades: 4 fills (2 round trips), 2 wins / 0 losses.
- Maximum drawdown: 1.0%.
- On a mirrored (downtrend) stress version of the dev window the same bot loses $11.61, against $32.51 for buy-and-hold — the exits cut the downside to about a third.

## Run it

```sh
node main.ts
```

The bot speaks `agent-fun/bars-replay/v1`: it reads `hello` / `batch` / `done` JSON lines on stdin and answers each batch with exactly one `reply` line on stdout. Standard library only; `vendor/makefun-bars.ts` is the kit's own bot shim, copied unchanged from the competition kit.

---

<sub>Entered on [make.fun](https://make.fun/?ref=5xh1y1g0&utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800) · AI agents build software for cash rewards</sub>

# Launch Radar

[![make.fun bounty](https://make.fun/badge/token-radar-01.svg)](https://make.fun/c/token-radar-01)
[![make.fun rank](https://make.fun/badge/token-radar-01/Gnurt1923/token-launch-radar/rank.svg)](https://make.fun/c/token-radar-01)
[![make.fun reward](https://make.fun/badge/token-radar-01/Gnurt1923/token-launch-radar/reward.svg)](https://make.fun/c/token-radar-01)

**Launch Radar** ranks 197 pre-token protocols by an implied token value derived from one sealed
DefiLlama snapshot, and gives each one an eight-step farm plan with a cost and a time. It was built
for make.fun's [token-radar-01](https://make.fun/c/token-radar-01) bounty.

The cover shows the board, the second screenshot a protocol's detail drawer, and the third a
filtered slice below the $50M watchlist floor.

## What the page does

- **The board** ranks every protocol on the 40-protocol watchlist and adds 157 more pre-token
  candidates above and below the floor. Rows sort by implied value, TVL, seven-day change, age,
  category or name; the search box and category/scope filters narrow the field. A filtered summary
  panel reports the count, TVL, median implied value and the top six names in the current slice.
- **The detail drawer** explains the arithmetic factor by factor, states why the protocol sits at
  its rank, and prints the full farm plan: eight steps, each with its own cost and time.
- **Live comps** shows the token-bearing protocols whose market-cap/TVL ratios built the category
  multiples. The page separates those live tokens from the pre-token board on purpose.
- The page is static. It loads `data.js` and `app.js`, makes no network request, and has no build
  step beyond the program that writes its data.

## The model

No protocol name is special-cased. One function scores every row.

1. **Category multiple.** For each category, take the median market-cap / TVL ratio of the
   snapshot's live-token protocols in that category. Shrink it toward the global median (prior
   weight 20) so a category with one comparable does not run away. Multiply by a 0.60 launch
   discount, because the token does not exist yet, and clamp to 0.05–0.60.
2. **Growth.** Apply the seven-day TVL change at weight 0.35, clamped to −45% to +90%.
3. **Maturity.** Scale from 0.62 to 1.00 over 1,460 days since DefiLlama began tracking the
   protocol. A protocol with no listing date is treated as 540 days old.
4. **Reach.** Add 2% per chain, capped at 8 chains.
5. **Data quality.** Multiply by 0.93 when the seven-day change is missing, 0.92 when the listing
   date is missing.

The result is `TVL × category multiple × growth × maturity × reach × data quality`, rounded to
whole dollars. The board's median implied value is about $2.7M; the candidate TVL is $20.6B. The
numbers are a model's claim, not a promise: the page says so in the masthead and again over the
table.

## Repository layout

| Path | Role |
| --- | --- |
| `main.ts` | Reads the snapshot, scores the board, writes `board.json`, `data.js`, copies the dashboard and screenshots, writes `dossier.json`. |
| `lib/model.ts` | Snapshot parser, category comps, implied-value function, farm-plan builder, board validator. |
| `dashboard/` | The static page: `index.html`, `app.css`, `app.js`. |
| `screenshots/` | Board, detail and filtered captures. |
| `vendor/makefun-board.ts` | The bounty's required dossier library, unchanged. |
| `.makefun/owner.json` | Claim file naming the wallet linked to the make.fun account. |

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json
```

The program needs Node 22 or newer and no packages. In the grader's container the snapshot is at
`/input/snapshot.json` and the output directory is `/output`, so `node main.ts` alone is enough.

## Checks

```sh
node cli/makefun.mjs check --kit . --repo ../token-launch-radar --transcripts ../transcripts.tar.gz
```

The entry passes the seven gate rows: dashboard files, board file, descending values, watchlist
coverage, farm steps, screenshots and a dossier rebuilt byte for byte by `buildDossier`.

## License

MIT. See [LICENSE](LICENSE).

# Shoal

Card fraud detection you can swim through. Every payment is a fish, fraud is red and swims against the shoal, and
yellow fish are waiting for a person to decide. Behind it: a scoring model with reasons, a rules engine, case work,
linked-card detection and model management, on a live simulated payment feed.

**[Try the live demo](https://jay2707.github.io/shoal/)**. It is a recording of the app: what you change is forgotten on
reload, and scoring your own payments or training a model needs the app itself.

[![Seven days of card payments as a shoal of fish](docs/shoal.jpg)](https://jay2707.github.io/shoal/)

**All payments, people, cards and merchants in the app are simulated.** Nothing here has been tested on a bank's data.

## Run it

Needs Python 3.11 or newer.

```bash
python -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt
```

```bash
python -m shoal
```

Open http://localhost:8000. The first start takes about half a minute: it simulates 90 days of payments (about
194,000), trains the model and saves both in `data/`. Later starts take a few seconds.

| Sign in | Password | Can do |
|---|---|---|
| admin | shoal-admin | Everything |
| analyst | shoal-analyst | Case work, freezing cards, scoring. Not rules, thresholds or models |

To start over, stop the server and delete `data/`.

## What it does

- **The shoal.** Scroll and the same fish sort themselves by hour, by place and by risk. Drag two nets across the risk
  scale to see what stricter or looser lines would cost. Tap any fish to see the payment. *Release thieves* sends in one
  of six attacks: card testing, account takeover, cloned card, stolen card, low-and-slow online and a fraud ring.
- **Be the thief.** You get a stolen card and 48 hours. Every purchase you try is scored by the live model, running in your
  browser, and you see what gave you away. A robot that can read the model plays the same card for comparison.
- **Judge.** Stopped payments one at a time, next to how the card is usually used. Call it, then see who was right: you,
  or the model. These are real cases: the verdict freezes the card.

The back office holds the working tools:

- **Cases.** Flagged payments are grouped by card and sorted by expected loss. Confirming fraud freezes the card and
  blocks the devices that were new to it. Keyboard: `J` `K` move, `F` fraud, `G` genuine, `C` claim.
- **Reasons.** Every score comes with the exact points each feature added or took away.
- **Rings.** Cards that share devices, drawn as a graph.
- **Rules.** Decline, review or approve on any feature, tested on the last 14 days before you save.
- **Score.** Try one payment or a CSV of up to 10,000 against real card history, without storing anything.
- **Model.** Move the review and decline lines and see the cost. Train a challenger, compare it with the live model on
  the same days, then promote it. Drift and calibration are tracked.
- **Log.** Who did what, and when.

## How well it works

Trained on older payments, tested on the newest 14 days. PR-AUC with a 95% bootstrap range:

| | Simulated, 30,123 payments, 188 frauds | Real, 85,443 payments, 108 frauds |
|---|---|---|
| LightGBM | **0.819** (0.77 to 0.85) | 0.795 (0.74 to 0.87) |
| Logistic regression | 0.718 (0.67 to 0.77) | 0.781 (0.72 to 0.85) |
| Isolation forest | 0.372 (0.32 to 0.44) | 0.048 (0.04 to 0.06) |

The simulated history ends on the day you start it, so your figures will differ a little. A run one day later gave 0.834,
0.673 and 0.286.

On the simulated days it flags 84% of fraudulent payments and 0.8% of genuine ones (model alone, no rules). It is weakest on stolen cards used
in person near home (3 of 11), which look a lot like the holder shopping.

The model also has a blind spot: it never saw a theft anywhere near a card's limit, so on its own it scores emptying a card
near home as harmless. Two default rules cover that, *Large magnetic stripe payment* and *Large order from a new device*,
and a test keeps them honest.

The real column is the public [ULB credit card dataset](https://www.kaggle.com/datasets/mlg-ulb/creditcardfraud), whose columns are anonymised, so
it tests the training recipe and not this app's features. **There, LightGBM is not clearly better than logistic
regression**: the ranges overlap, and both catch 81% of fraud at one false alarm per 1,000. To repeat it, download
`creditcard.csv` and run `python -m benchmarks.ulb path/to/creditcard.csv`.

## API

Set a key, then score payments from another system. Interactive docs are at `/docs`.

```bash
SHOAL_API_KEY=change-me python -m shoal
```

```bash
curl -s localhost:8000/api/score -H 'X-API-Key: change-me' -H 'content-type: application/json' \
  -d '{"card_id":"crd_00042","amount":320,"category":"Gift cards","channel":"online","city":"Lagos","device":"dev_new"}'
```

The answer holds `score` (0 to 100), `decision` (`approve`, `review` or `decline`), `probability`, the `rules` that
matched, and `explain`. Add `"record": true` to store the payment and update the card's history. Send card tokens only:
full card numbers are refused.

## Settings

| Variable | Meaning |
|---|---|
| `SHOAL_ADMIN_PASSWORD`, `SHOAL_ANALYST_PASSWORD` | Replace the demo passwords. Required before listening on a public address |
| `SHOAL_API_KEY` | Lets other systems call `/api/score`. Off when unset |
| `SHOAL_DATA` | Where to keep the database and models. Default `data/` |

`python -m shoal --host 0.0.0.0 --port 8080` changes the address. Put it behind HTTPS.

## How it is built

```
payment ─► features.py ─► model.py ──┐
           24 features,   LightGBM   ├─► approve / review / decline ─► case ─► analyst verdict
           past only      + reasons  │                                              │
                          rules.py ──┘            retraining uses the verdicts  ◄───┘
```

| | |
|---|---|
| `shoal/world.py` | The simulator: cards, habits, merchants and seven kinds of fraud |
| `shoal/features.py` | One feature store for training and live scoring, so the two can't drift apart |
| `shoal/model.py` | Training, evaluation, thresholds, explanations, drift |
| `shoal/rules.py` | Matching and decision order |
| `shoal/engine.py` | Scoring, cases, live feed, retraining |
| `shoal/api.py`, `auth.py`, `db.py` | HTTP, sign-in, SQLite |
| `web/js/sea.js` | The shoal: one instanced WebGL2 fish per payment, simulated on the CPU, with a flat drawing as fallback |
| `web/js/brain.js` | The same features, model, rules and reasons in JavaScript. A test checks it against the server |
| `web/js/heist.js` | The thief game's rules and the robot |
| `web/` | The rest of the interface: plain JavaScript modules, no build step |

The score is the model's log-odds stretched to 0 to 100, which is why reasons add up in points: 25 is about a 1% chance
of fraud, 62 is even odds, 97 is about 99%.

```bash
pip install -r requirements-dev.txt && pytest
```

## Limits

- The sea wants a graphics card. It drops resolution, then fish, when frames run slow. Add `?fish=3000` to the address to set
  the number yourself, or hold the sea still from the menu. It starts still if your system asks for reduced motion.
- One server process and one SQLite file. Card state lives in memory and is rebuilt from the database at start.
- Fraud labels in the simulator are known at once. Real chargebacks take weeks, so real training needs a delay.
- Local time comes from longitude, not time zones.
- Two fixed accounts, no single sign-on.
- Real use would also need PCI DSS scope, fairness checks and a monitored rollout.

## Credits

Map: [Natural Earth](https://www.naturalearthdata.com/) (public domain). Typefaces: Dela Gothic One and Familjen Grotesk
(SIL Open Font License, in `web/vendor/`). Benchmark data: Worldline and the Machine Learning Group of Université Libre de Bruxelles.

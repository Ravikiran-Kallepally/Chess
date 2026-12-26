# Chess Coach

A personal chess trainer built on chess.com's public game archive and Stockfish.
It reviews every game you play, explains your mistakes in plain English, turns them
into puzzles, and compares your habits with Magnus Carlsen's blitz and rapid games.

## Features

| Feature | What it does |
|---|---|
| **Game Review** | Every move labelled Best / Excellent / Good / Inaccuracy / Mistake / Miss / Blunder, accuracy %, eval graph, coach explanation ("this leaves your knight on c3 unprotected, Bxc3 wins it") |
| **Retry my mistakes** | Replay any game and play the right move at each of your mistakes |
| **What would Magnus play?** | In the opening, shows what Magnus played from the same position (7,400 positions from his games) |
| **Puzzles** | Your own mistakes, with spaced repetition, plus 1,200 positions from Magnus's games (Beginner / Intermediate / Guess-the-move) |
| **Play & Coach** | Play bots from ~250 to ~1900; the coach stops you before a blunder and explains why |
| **Lessons** | Short lessons ranked by your most common mistakes, each with a drill |
| **Stats** | You vs Magnus: errors per 100 moves, mistake causes, when you blunder, how games end, castling, early queen moves, clock use, rating trend |

## Run locally

Requirements: Python 3.10+, `pip install chess`, and Stockfish in `tools/stockfish(.exe)`
([download](https://stockfishchess.org/download/)).

```bash
python fetch_games.py MagnusCarlsen RobbieKieran   # download games
python build_trainer.py                            # Magnus puzzles  -> app/data/magnus_puzzles.js
python book.py                                     # Magnus opening book
python review.py RobbieKieran                      # review your games
python review.py MagnusCarlsen --sample 150 --classes blitz,rapid
python coach.py                                    # opens http://localhost:8765
```

Change the username in `config.json`. The app syncs new games automatically while it is open.

## Online version (GitHub Pages)

`.github/workflows/pages.yml` runs every 30 minutes. It downloads new chess.com games, reviews
them with Stockfish, commits the reviews, builds the static site (`python export_site.py`) and
deploys it. In the online version the coach, bot and analysis run in your browser
(Stockfish 19 Lite, WebAssembly), and puzzle progress is saved in the browser.

One-time setup: **Settings → Pages → Build and deployment → Source: GitHub Actions**, then
**Actions → Sync games & deploy → Run workflow**.

## Files

- `fetch_games.py`: downloads chess.com monthly archives (cached per month)
- `review.py`: game review engine (classification, explanations, puzzles)
- `build_trainer.py`: picks instructive positions from Magnus's games and scores every legal move
- `book.py`: Magnus opening book
- `stats.py`: you vs Magnus statistics and coaching priorities
- `coach.py`: local server (API + static app)
- `export_site.py`: static build for GitHub Pages
- `app/`: the web app (vanilla JS + chess.js); `app/js/static.js` + `coachlogic.js` + `engine.js` replace the server online

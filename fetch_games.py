"""Download a chess.com player's full public game archive.

Usage:  python fetch_games.py MagnusCarlsen RobbieKieran

Each month is saved to data/<user>/<YYYY-MM>.json. Past months never change,
so they are downloaded once; the current month is always re-downloaded.
"""
import json
import sys
import time
import urllib.request
from datetime import date
from pathlib import Path

UA = {"User-Agent": "personal-chess-trainer/1.0"}
ROOT = Path(__file__).parent / "data"


def get_json(url: str) -> dict:
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except Exception as e:  # rate limit (429) or network blip: back off
            if attempt == 3:
                raise
            print(f"  retry {url}: {e}")
            time.sleep(2 ** attempt * 2)


def fetch(user: str) -> None:
    user_l = user.lower()
    out = ROOT / user_l
    out.mkdir(parents=True, exist_ok=True)
    archives = get_json(f"https://api.chess.com/pub/player/{user_l}/games/archives")["archives"]
    this_month = date.today().strftime("%Y-%m")
    total = 0
    for url in archives:
        y, m = url.rstrip("/").split("/")[-2:]
        f = out / f"{y}-{m}.json"
        if f.exists() and f"{y}-{m}" != this_month:
            total += len(json.loads(f.read_text(encoding="utf-8"))["games"])
            continue
        games = get_json(url)["games"]
        f.write_text(json.dumps({"games": games}), encoding="utf-8")
        total += len(games)
        print(f"  {user} {y}-{m}: {len(games)} games")
        time.sleep(0.3)  # be polite: chess.com asks clients to download serially
    print(f"{user}: {total} games in {len(archives)} months -> {out}")


if __name__ == "__main__":
    for u in sys.argv[1:] or ["MagnusCarlsen", "RobbieKieran"]:
        fetch(u)

"""Build the static GitHub Pages site into ./site

    python export_site.py

Copies app/ and writes the data the app would normally get from coach.py
as static JSON under site/api/. Engine features run in the browser (Stockfish WASM).
"""
import json
import shutil
import time

import stats
from chesslib import ROOT

SITE = ROOT / "site"


def dump(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, separators=(",", ":")), encoding="utf-8")


def main():
    cfg = json.loads((ROOT / "config.json").read_text())
    user = cfg["username"]
    if SITE.exists():
        shutil.rmtree(SITE)
    shutil.copytree(ROOT / "app", SITE)
    api = SITE / "api"
    reviews = stats.load_reviews(user)
    for r in reviews:
        dump(api / "review" / f"{r['uuid']}.json", r)
    dump(api / "games.json", stats.games_summary(reviews))
    dump(api / "puzzles_mine.json", stats.my_puzzles(reviews))
    dump(api / "stats.json", stats.compute(user))
    dump(api / "state.json", {"user": user, "reviewed": len(reviews),
                              "puzzles": sum(len(r["puzzles"]) for r in reviews)})
    shutil.copy(ROOT / "data" / "magnus_book.json", api / "book.json")
    now = int(time.time())
    (SITE / "static-config.js").write_text(
        f"window.STATIC_MODE=true;window.STATIC_INFO={json.dumps({'user': user, 'updated': now, 'version': now})};",
        encoding="utf-8")
    (SITE / ".nojekyll").write_text("")
    size = sum(f.stat().st_size for f in SITE.rglob("*") if f.is_file()) / 1e6
    print(f"site/ built for {user}: {len(reviews)} games, {size:.1f} MB")


if __name__ == "__main__":
    main()

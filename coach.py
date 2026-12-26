"""Chess Coach – local app server.

    python coach.py            -> opens http://localhost:8765

Endpoints (JSON):
  GET  /api/state                 sync status, counts
  POST /api/sync                  download new chess.com games + review them
  GET  /api/games                 your reviewed games (summaries)
  GET  /api/review/<uuid>         full move-by-move review
  GET  /api/puzzles/mine          puzzles made from your mistakes (+ progress)
  POST /api/progress              {id, correct}  spaced-repetition update
  GET  /api/stats                 you vs Magnus
  POST /api/book                  {fen} -> what Magnus played here
  POST /api/analyse               {fen, depth, multipv}
  POST /api/explain               {fen, uci} -> grade + coach explanation of a move
  POST /api/bot                   {fen, level} -> bot move
"""
import json
import math
import random
import sys
import threading
import time
import traceback
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import chess
import chess.engine

import book as bookmod
import fetch_games
import review
import stats
from chesslib import ROOT, cp, open_engine, win_pct

CONFIG = ROOT / "config.json"
PROGRESS = ROOT / "data" / "progress.json"
APP = ROOT / "app"
PORT = 8765

cfg = json.loads(CONFIG.read_text()) if CONFIG.exists() else {"username": "RobbieKieran"}
CONFIG.write_text(json.dumps(cfg, indent=1))
USER = cfg["username"]

lock = threading.Lock()  # one engine for interactive requests
engine = None
BOOK = {}
state = {"syncing": False, "phase": "idle", "done": 0, "total": 0, "last_sync": None, "error": None,
         "new_games": 0}
_cache = {"reviews": None, "mtime": 0}

# ---------------------------------------------------------------- helpers

def reviews():
    d = review.review_dir(USER)
    m = max((f.stat().st_mtime for f in d.glob("*.json")), default=0)
    if _cache["reviews"] is None or m != _cache["mtime"]:
        _cache["reviews"] = stats.load_reviews(USER)
        _cache["mtime"] = m
    return _cache["reviews"]


def load_progress():
    return json.loads(PROGRESS.read_text()) if PROGRESS.exists() else {}


def save_progress(p):
    PROGRESS.write_text(json.dumps(p))


BOX_DAYS = [0, 1, 3, 7, 16, 35]


def do_sync():
    try:
        state.update(syncing=True, phase="downloading", done=0, total=0, error=None)
        before = len(list(review.review_dir(USER).glob("*.json")))
        fetch_games.fetch(USER)
        state["phase"] = "reviewing"

        def prog(d, t):
            state.update(done=d, total=t)

        review.run(USER, workers=8, progress=prog)
        after = len(list(review.review_dir(USER).glob("*.json")))
        state.update(new_games=after - before, last_sync=time.time())
    except Exception as e:
        traceback.print_exc()
        state["error"] = str(e)
    finally:
        state.update(syncing=False, phase="idle")


def analyse(fen, depth=14, multipv=3):
    b = chess.Board(fen)
    if b.is_game_over():
        return {"lines": [], "over": True}
    with lock:
        infos = engine.analyse(b, chess.engine.Limit(depth=depth), multipv=multipv)
    lines = []
    for info in infos:
        pv = info.get("pv") or []
        bb = b.copy(); sans = []
        for m in pv[:8]:
            sans.append(bb.san(m)); bb.push(m)
        lines.append({"uci": [m.uci() for m in pv[:8]], "san": sans,
                      "cp": cp(info["score"], chess.WHITE)})
    return {"lines": lines}


def explain_move(fen, uci, depth=13):
    b = chess.Board(fen)
    mv = chess.Move.from_uci(uci)
    if mv not in b.legal_moves:
        return {"error": "illegal"}
    after = b.copy(); after.push(mv)
    with lock:
        ib = engine.analyse(b, chess.engine.Limit(depth=depth))
        if after.is_checkmate():
            ia = {"score": chess.engine.PovScore(chess.engine.Mate(0), after.turn), "pv": []}
        elif after.is_game_over():
            ia = {"score": chess.engine.PovScore(chess.engine.Cp(0), after.turn), "pv": []}
        else:
            ia = engine.analyse(after, chess.engine.Limit(depth=depth))
        mover = b.turn
        eb, ea = cp(ib["score"], mover), cp(ia["score"], mover)
        loss = max(0.0, win_pct(eb) - win_pct(ea))
        best = (ib.get("pv") or [None])[0]
        cls = review.classify(loss, best == mv, None, b.legal_moves.count() == 1)
        why, themes = ("", [])
        if cls in ("inaccuracy", "mistake", "blunder", "miss"):
            why, themes = review.explain(b, mv, ib, ia, cls)
    return {"cls": cls, "loss": round(loss, 1), "why": why, "themes": themes,
            "best": b.san(best) if best else None, "bestUci": best.uci() if best else None,
            "eval": cp(ia["score"], chess.WHITE)}


def review_pgn(pgn, color, result):
    """Review a game played in the app (vs the bot). Not saved to your stats."""
    mine_res = {"1-0": "win" if color == "w" else "checkmated", "0-1": "win" if color == "b" else "checkmated"}.get(result, "agreed")
    opp_res = "win" if mine_res != "win" and mine_res != "agreed" else ("resigned" if mine_res == "win" else "agreed")
    bot = {"username": "Bot", "result": opp_res, "rating": None}
    me = {"username": USER, "result": mine_res, "rating": None}
    g = {"pgn": pgn, "uuid": f"local-{int(time.time())}", "url": None, "end_time": int(time.time()),
         "time_class": "practice", "time_control": "-", "eco": "",
         "white": me if color == "w" else bot, "black": bot if color == "w" else me}
    with lock:  # review._engine() is shared with explain_move
        return review._review_game(g, USER)


# bot levels: (depth, chance of a random move, softmax temperature in cp)
BOT = {1: (1, 0.40, 400), 2: (2, 0.28, 300), 3: (3, 0.18, 220), 4: (4, 0.12, 160),
       5: (6, 0.07, 110), 6: (8, 0.04, 70), 7: (10, 0.02, 40), 8: (14, 0.0, 15)}
BOT_ELO = {1: 250, 2: 400, 3: 550, 4: 700, 5: 900, 6: 1100, 7: 1400, 8: 1900}


def bot_move(fen, level, magnus_openings=True):
    b = chess.Board(fen)
    if b.is_game_over():
        return {"uci": None}
    if magnus_openings and b.ply() < 24:
        opts = bookmod.lookup(BOOK, b)
        if opts:
            pick = random.choices(opts, weights=[o["games"] for o in opts])[0]
            return {"uci": pick["uci"], "san": pick["san"], "book": True}
    depth, rnd, temp = BOT[max(1, min(8, int(level)))]
    legal = list(b.legal_moves)
    if random.random() < rnd:
        mv = random.choice(legal)
        return {"uci": mv.uci(), "san": b.san(mv)}
    with lock:
        infos = engine.analyse(b, chess.engine.Limit(depth=depth), multipv=min(6, len(legal)))
    cands = [(i["pv"][0], cp(i["score"], b.turn)) for i in infos if i.get("pv")]
    top = max(c for _, c in cands)
    w = [math.exp((c - top) / temp) for _, c in cands]
    mv = random.choices([m for m, _ in cands], weights=w)[0]
    return {"uci": mv.uci(), "san": b.san(mv)}


# ---------------------------------------------------------------- http

class H(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(APP), **kw)

    def log_message(self, fmt, *args):
        if "/api/" in (args[0] if args else "") and "state" not in args[0]:
            sys.stderr.write("%s\n" % (fmt % args))

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_json(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        return json.loads(self.rfile.read(n) or b"{}")

    def do_GET(self):
        p = self.path.split("?")[0]
        try:
            if p == "/api/state":
                rv = reviews()
                return self.send_json({**state, "user": USER, "reviewed": len(rv),
                                       "puzzles": sum(len(r["puzzles"]) for r in rv),
                                       "bot_elo": BOT_ELO})
            if p == "/api/games":
                out = []
                for r in reversed(reviews()):
                    s = {k: v for k, v in r.items() if k not in ("moves", "puzzles")}
                    me = r["moves"]
                    s["n_puzzles"] = len(r["puzzles"])
                    s["my_blunders"] = r["stats"][r["color"]]["counts"]["blunder"]
                    out.append(s)
                return self.send_json(out)
            if p.startswith("/api/review/"):
                uid = p.rsplit("/", 1)[-1]
                f = review.review_dir(USER) / f"{uid}.json"
                if not f.exists():
                    return self.send_json({"error": "not found"}, 404)
                return self.send_json(json.loads(f.read_text(encoding="utf-8")))
            if p == "/api/puzzles/mine":
                prog = load_progress()
                out = []
                for r in reversed(reviews()):
                    for pz in r["puzzles"]:
                        out.append({**pz, "game": {"opp": r["opp"], "result": r["result"], "color": r["color"],
                                                   "uuid": r["uuid"], "end_time": r["end_time"]},
                                    "progress": prog.get(pz["id"])})
                return self.send_json(out)
            if p == "/api/progress":
                return self.send_json(load_progress())
            if p == "/api/stats":
                return self.send_json(stats.compute(USER))
        except Exception as e:
            traceback.print_exc()
            return self.send_json({"error": str(e)}, 500)
        return super().do_GET()

    def do_POST(self):
        p = self.path
        try:
            b = self.body()
            if p == "/api/sync":
                if not state["syncing"]:
                    threading.Thread(target=do_sync, daemon=True).start()
                return self.send_json({"ok": True})
            if p == "/api/progress":
                prog = load_progress()
                e = prog.get(b["id"], {"box": 0, "seen": 0, "right": 0})
                e["seen"] += 1
                if b.get("correct"):
                    e["right"] += 1
                    e["box"] = min(len(BOX_DAYS) - 1, e["box"] + 1)
                    e["due"] = time.time() + BOX_DAYS[e["box"]] * 86400
                else:
                    e["box"] = 0
                    e["due"] = time.time() + 600
                e["last"] = time.time()
                prog[b["id"]] = e
                save_progress(prog)
                return self.send_json(e)
            if p == "/api/book":
                return self.send_json(bookmod.lookup(BOOK, chess.Board(b["fen"])))
            if p == "/api/analyse":
                return self.send_json(analyse(b["fen"], int(b.get("depth", 14)), int(b.get("multipv", 3))))
            if p == "/api/explain":
                return self.send_json(explain_move(b["fen"], b["uci"]))
            if p == "/api/review_pgn":
                return self.send_json(review_pgn(b["pgn"], b["color"], b.get("result", "*")))
            if p == "/api/bot":
                return self.send_json(bot_move(b["fen"], b.get("level", 2), b.get("book", True)))
        except Exception as e:
            traceback.print_exc()
            return self.send_json({"error": str(e)}, 500)
        self.send_json({"error": "unknown endpoint"}, 404)


def main():
    global engine, BOOK
    engine = open_engine(threads=2, hash_mb=128)
    BOOK = bookmod.load()
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), H)
    url = f"http://localhost:{PORT}"
    print(f"Chess Coach for {USER} running at {url}  (Ctrl+C to stop)")
    if "--no-browser" not in sys.argv:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        engine.quit()


if __name__ == "__main__":
    main()

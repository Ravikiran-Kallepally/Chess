"""Build 'Guess Magnus's move' puzzles from his blitz + rapid games.

For each chosen position Stockfish scores EVERY legal move, so the app can grade
any guess and show the punishing reply.  Output: app/data/magnus_puzzles.js

Usage: python build_trainer.py [--per-level 400] [--workers 10] [--depth 10]
"""
import argparse
import json
import multiprocessing as mp
import random

import chess

from chesslib import (MATE, ROOT, describe_capture, load_games, material, open_engine,
                      parse, score_all_moves, threat, user_color, win_pct)

MAGNUS = "MagnusCarlsen"
_eng = None
_depth = 10


def _init(depth):
    global _eng, _depth
    _eng = open_engine(threads=1, hash_mb=32)
    _depth = depth


def phase(board):
    if board.fullmove_number <= 12:
        return "opening"
    heavy = sum(len(board.pieces(pt, c)) * v for c in (chess.WHITE, chess.BLACK)
                for pt, v in ((chess.QUEEN, 9), (chess.ROOK, 5), (chess.BISHOP, 3), (chess.KNIGHT, 3)))
    return "endgame" if heavy <= 26 else "middlegame"


def game_meta(g, game, board, clock):
    h = game.headers
    return {"w": h.get("White"), "b": h.get("Black"), "wr": h.get("WhiteElo"), "br": h.get("BlackElo"),
            "date": h.get("UTCDate", "").replace(".", "-"), "tc": g.get("time_class"),
            "tcs": g.get("time_control"), "url": g.get("url"), "move": board.fullmove_number,
            "clock": round(clock) if clock is not None else None, "result": h.get("Result")}


def make_puzzle(board, played, last, meta, ident, eng, depth, require_good=True):
    """Analyse position; return puzzle dict or None if not instructive."""
    if board.legal_moves.count() < 2:
        return None
    moves = score_all_moves(eng, board, depth)
    best, second = moves[0], moves[1]
    if abs(best["cp"]) > 900 and best["cp"] < MATE - 100:
        return None  # game already decided, little to learn
    played_m = next((m for m in moves if m["uci"] == played.uci()), None)
    if played_m is None:
        return None
    wp_best = win_pct(best["cp"])
    if require_good and wp_best - win_pct(played_m["cp"]) > 6:
        return None  # Magnus slipped here (fast games!) – don't teach it
    wp_gap = wp_best - win_pct(second["cp"])

    tags = []
    mover = board.turn
    if best["cp"] >= MATE - 100:
        tags.append("mate")
    # material swing along the best line
    b = board.copy()
    m0 = material(b, mover) - material(b, not mover)
    for i, san in enumerate(best["pv"][:5]):
        try:
            b.push_san(san)
        except ValueError:
            break
    if material(b, mover) - material(b, not mover) - m0 >= 2:
        tags.append("win-material")
    t_gain, t_san = threat(eng, board, depth=max(6, depth - 2))
    # opponent's eval if they could move again vs. the real eval
    if t_san and t_gain - (-best["cp"]) >= 200:
        tags.append("defend")
    bm = chess.Move.from_uci(best["uci"])
    if board.is_capture(bm):
        tags.append("capture")
        if last is not None and bm.to_square == last.to_square:
            tags.append("recapture")
    if board.gives_check(bm):
        tags.append("check")

    if wp_gap >= 15 and any(t in tags for t in ("mate", "win-material", "defend")):
        level = "beginner"
    elif wp_gap >= 7:
        level = "intermediate"
    else:
        level = "magnus"

    return {
        "id": ident, "fen": board.fen(), "last": last.uci() if last else None,
        "played": played.uci(), "level": level, "tags": tags, "phase": phase(board),
        "threat": t_san if "defend" in tags else None,
        # compact: [uci, san, cp, reply_san]
        "moves": [[m["uci"], m["san"], m["cp"], m["reply"]] for m in moves],
        "pv": best["pv"], "game": meta,
    }


def work(g):
    try:
        game = parse(g)
        color = user_color(g, MAGNUS)
        board = game.board()
        cands = []
        prev = None
        for nxt in game.mainline():
            mv = nxt.move
            if board.turn == color and board.fullmove_number >= 4:
                cands.append((board.copy(), mv, prev, nxt))
            prev = mv
            board.push(mv)
        random.shuffle(cands)
        out = []
        for b, mv, last, nxt in cands[:3]:
            clk = nxt.clock()  # Magnus' clock right after playing the move
            if clk is not None and clk < 12:
                continue  # time-scramble moves are mostly instinct
            meta = game_meta(g, game, b, clk)
            p = make_puzzle(b, mv, last, meta, f"{g['uuid'][:8]}-{b.ply()}", _eng, _depth)
            if p:
                out.append(p)
        return out
    except Exception as e:
        return [{"error": str(e)}]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--per-level", type=int, default=400)
    ap.add_argument("--workers", type=int, default=10)
    ap.add_argument("--depth", type=int, default=10)
    a = ap.parse_args()

    games = list(load_games(MAGNUS))
    random.seed(7)
    random.shuffle(games)
    print(f"{len(games)} blitz+rapid games")
    got = {"beginner": [], "intermediate": [], "magnus": []}
    done = 0
    with mp.Pool(a.workers, initializer=_init, initargs=(a.depth,)) as pool:
        for res in pool.imap_unordered(work, games, chunksize=2):
            done += 1
            for p in res:
                if "error" in p:
                    continue
                lst = got[p["level"]]
                if len(lst) < a.per_level:
                    lst.append(p)
            if done % 100 == 0:
                print(f"  {done} games -> " + ", ".join(f"{k} {len(v)}" for k, v in got.items()), flush=True)
            if all(len(v) >= a.per_level for v in got.values()):
                pool.terminate()
                break
    puzzles = [p for v in got.values() for p in v]
    out = ROOT / "app" / "data"
    out.mkdir(parents=True, exist_ok=True)
    (out / "magnus_puzzles.js").write_text(
        "window.MAGNUS_PUZZLES = " + json.dumps(puzzles, separators=(",", ":")) + ";\n", encoding="utf-8")
    print(f"wrote {len(puzzles)} puzzles from {done} games")


if __name__ == "__main__":
    main()

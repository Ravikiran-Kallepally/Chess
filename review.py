"""Game Review: classify every move, explain mistakes in plain English, make puzzles.

Writes one file per game: data/reviews/<user>/<uuid>.json
Usage: python review.py RobbieKieran [--workers 10] [--limit N]
"""
import argparse
import json
import multiprocessing as mp
import random

import chess
import chess.engine

from chesslib import (MATE, PIECE_NAME, PIECE_VALUE, ROOT, cp, load_games, material,
                      open_engine, parse, score_all_moves, threat, user_color, win_pct)

DEPTH = 11
PUZZLE_DEPTH = 10
CLASSES = ["best", "excellent", "good", "inaccuracy", "mistake", "miss", "blunder"]


def review_dir(user):
    d = ROOT / "data" / "reviews" / user.lower()
    d.mkdir(parents=True, exist_ok=True)
    return d


def classify(loss, is_best, prev_class, forced):
    if forced:
        return "forced"
    if is_best or loss <= 1:
        return "best"
    if loss < 4:
        return "excellent"
    if loss < 8:
        return "good"
    if prev_class in ("mistake", "blunder") and loss >= 8:
        return "miss"  # opponent just erred and you didn't punish it
    if loss < 14:
        return "inaccuracy"
    if loss < 22:
        return "mistake"
    return "blunder"


def accuracy(loss):
    return max(0.0, min(100.0, 103.1668 * 2.718281828 ** (-0.04354 * loss) - 3.1669))


def blended_accuracy(losses):
    """Mean of per-move accuracy blended with its harmonic mean, so blunders weigh heavily."""
    if not losses:
        return None
    a = [max(1.0, accuracy(x)) for x in losses]
    mean = sum(a) / len(a)
    harm = len(a) / sum(1 / x for x in a)
    return (mean + harm) / 2


def sq(s):
    return chess.square_name(s)


def swing(board, pv, mover, plies=5):
    """Material change for `mover` along a PV."""
    b = board.copy()
    m0 = material(b, mover) - material(b, not mover)
    for m in pv[:plies]:
        if m not in b.legal_moves:
            break
        b.push(m)
    return material(b, mover) - material(b, not mover) - m0


def fork_targets(board_after_reply, sq_from):
    """Valuable enemy pieces attacked by the piece standing on sq_from."""
    b = board_after_reply
    p = b.piece_at(sq_from)
    if not p:
        return []
    out = []
    for t in b.attacks(sq_from):
        q = b.piece_at(t)
        if q and q.color != p.color and (q.piece_type == chess.KING or
                                         PIECE_VALUE[q.piece_type] > PIECE_VALUE[p.piece_type] or
                                         not b.is_attacked_by(q.color, t)):
            out.append(q)
    return out


def mate_in(c):
    # python-chess Mate(n).score(mate_score=MATE) == MATE - n, with n counted in moves
    return MATE - abs(c) if abs(c) >= MATE - 200 else None


def explain(board, move, info_before, info_after, cls):
    """Coach text for a weak move. board = position before `move`."""
    mover = board.turn
    you_san = board.san(move)
    best_pv = info_before.get("pv") or []
    best = best_pv[0] if best_pv else None
    best_san = board.san(best) if best else None
    after = board.copy(); after.push(move)
    reply_pv = info_after.get("pv") or []
    reply = reply_pv[0] if reply_pv else None
    e_before = cp(info_before["score"], mover)
    e_after = cp(info_after["score"], mover)
    parts, themes = [], []

    # 1) what does the move allow?
    if e_after <= -(MATE - 200):
        n = mate_in(e_after)
        line = san_line(after, reply_pv, 2 * n - 1 if n else 5)
        parts.append(f"{you_san} allows checkmate in {n}: {line}.")
        themes.append("allowed-mate")
    elif reply is not None:
        lost = swing(after, reply_pv, mover)  # negative = you lose material
        reply_san = after.san(reply)
        if after.is_capture(reply) and lost <= -2:
            victim = after.piece_at(reply.to_square)
            vname = PIECE_NAME[victim.piece_type] if victim else "pawn"
            if reply.to_square == move.to_square:
                parts.append(f"Your {vname} on {sq(move.to_square)} isn't safe there — "
                             f"{reply_san} wins it.")
            else:
                parts.append(f"This leaves your {vname} on {sq(reply.to_square)} unprotected — "
                             f"{reply_san} wins it.")
            themes.append("hung-piece")
        elif lost <= -2:
            b2 = after.copy(); b2.push(reply)
            tg = fork_targets(b2, reply.to_square)
            if len(tg) >= 2:
                names = " and ".join(PIECE_NAME[p.piece_type] for p in tg[:2])
                parts.append(f"This allows a fork: {reply_san} attacks your {names} at the same time.")
                themes.append("allowed-fork")
            else:
                parts.append(f"This lets your opponent win material with {reply_san} "
                             f"({san_line(after, reply_pv, 4)}).")
                themes.append("lost-material")

    # 2) what did you miss?
    if best is not None and best != move:
        if e_before >= MATE - 200:
            n = mate_in(e_before)
            parts.append(f"You had checkmate in {n}! {san_line(board, best_pv, 2 * n - 1)}.")
            themes.append("missed-mate")
        else:
            gain = swing(board, best_pv, mover)
            if gain >= 2 and board.is_capture(best):
                victim = board.piece_at(best.to_square)
                vname = PIECE_NAME[victim.piece_type] if victim else "pawn"
                parts.append(f"You could have won a {vname} with {best_san}.")
                themes.append("missed-capture")
            elif gain >= 2:
                parts.append(f"{best_san} would have won material ({san_line(board, best_pv, 4)}).")
                themes.append("missed-tactic")
        if not themes or themes == ["lost-material"]:
            t_gain, t_san = threat(_engine(), board, depth=8)
            if t_san and t_gain - (-e_before) >= 200:
                parts.append(f"Your opponent was threatening {t_san}. Before every move, ask: "
                             f"\u201cwhat does my opponent want to do next?\u201d")
                themes.append("ignored-threat")
        if not parts or (themes and themes[-1] not in ("missed-mate", "missed-capture", "missed-tactic")):
            parts.append(f"Better was {best_san} ({san_line(board, best_pv, 3)}).")
    if not themes:
        themes.append("positional")
    return " ".join(parts), themes


def san_line(board, pv, n):
    b = board.copy()
    out = []
    for m in pv[:max(1, n)]:
        if m not in b.legal_moves:
            break
        num = f"{b.fullmove_number}." if b.turn == chess.WHITE else (f"{b.fullmove_number}..." if not out else "")
        out.append(num + b.san(m))
        b.push(m)
    return " ".join(out)


_eng = None


def _engine():
    global _eng
    if _eng is None:
        _eng = open_engine(threads=1, hash_mb=64)
    return _eng


def review_game(args):
    g, user = args
    try:
        return _review_game(g, user)
    except Exception as e:  # keep the batch going
        return {"uuid": g.get("uuid"), "error": repr(e)}


def _review_game(g, user):
    eng = _engine()
    game = parse(g)
    me = user_color(g, user)
    board = game.board()
    nodes = list(game.mainline())
    # analyse every position (before each move + the final one)
    infos = []
    b = board.copy()
    for n in nodes:
        infos.append(eng.analyse(b, chess.engine.Limit(depth=DEPTH)))
        b.push(n.move)
    if b.is_checkmate():
        infos.append({"score": chess.engine.PovScore(chess.engine.Mate(0), b.turn), "pv": []})
    elif b.is_game_over():
        infos.append({"score": chess.engine.PovScore(chess.engine.Cp(0), b.turn), "pv": []})
    else:
        infos.append(eng.analyse(b, chess.engine.Limit(depth=DEPTH)))

    moves, puzzles = [], []
    prev_class = None
    prev_clock = {chess.WHITE: None, chess.BLACK: None}
    tc = g.get("time_control", "")
    inc = int(tc.split("+")[1]) if "+" in tc else 0
    start = int(tc.split("+")[0]) if tc.split("+")[0].isdigit() else None
    for i, n in enumerate(nodes):
        mover = board.turn
        e_before = cp(infos[i]["score"], mover)
        e_after = cp(infos[i + 1]["score"], mover)
        loss = max(0.0, win_pct(e_before) - win_pct(e_after))
        best = (infos[i].get("pv") or [None])[0]
        forced = board.legal_moves.count() == 1
        cls = classify(loss, best == n.move, prev_class, forced)
        clk = n.clock()
        spent = None
        if clk is not None:
            before = prev_clock[mover] if prev_clock[mover] is not None else start
            if before is not None:
                spent = round(max(0.0, before - clk + inc), 1)
            prev_clock[mover] = clk
        rec = {
            "ply": i, "san": board.san(n.move), "uci": n.move.uci(), "color": "w" if mover else "b",
            "eval": cp(infos[i + 1]["score"], chess.WHITE), "cls": cls, "loss": round(loss, 1),
            "best": board.san(best) if best else None, "bestUci": best.uci() if best else None,
            "clock": round(clk, 1) if clk is not None else None, "spent": spent,
        }
        if cls in ("inaccuracy", "mistake", "miss", "blunder"):
            text, themes = explain(board, n.move, infos[i], infos[i + 1], cls)
            rec["why"], rec["themes"] = text, themes
            if mover == me and cls in ("mistake", "miss", "blunder") and abs(e_before) < 1500:
                sm = score_all_moves(eng, board, PUZZLE_DEPTH)
                puzzles.append({
                    "id": f"{g['uuid'][:8]}-{i}", "fen": board.fen(),
                    "last": nodes[i - 1].move.uci() if i else None,
                    "played": n.move.uci(), "cls": cls, "themes": themes, "why": text,
                    "moves": [[m["uci"], m["san"], m["cp"], m["reply"]] for m in sm],
                    "pv": sm[0]["pv"], "url": g.get("url"), "move": board.fullmove_number,
                    "date": game.headers.get("UTCDate", "").replace(".", "-"),
                })
        moves.append(rec)
        prev_class = cls
        board.push(n.move)

    def side_stats(color):
        ms = [m for m in moves if m["color"] == ("w" if color else "b")]
        cnt = {c: sum(1 for m in ms if m["cls"] == c) for c in CLASSES + ["forced"]}
        acc = blended_accuracy([m["loss"] for m in ms])
        return {"accuracy": round(acc, 1) if acc is not None else None, "counts": cnt, "moves": len(ms)}

    h = game.headers
    mine = g["white"] if me else g["black"]
    opp = g["black"] if me else g["white"]
    return {
        "uuid": g["uuid"], "url": g.get("url"), "end_time": g.get("end_time"),
        "date": h.get("UTCDate", "").replace(".", "-"), "time_class": g.get("time_class"),
        "time_control": tc, "color": "w" if me else "b", "result": mine["result"],
        "opp_result": opp["result"], "me": mine["username"], "my_rating": mine.get("rating"),
        "opp": opp["username"], "opp_rating": opp.get("rating"),
        "opening": (g.get("eco") or "").rsplit("/", 1)[-1].replace("-", " "),
        "termination": h.get("Termination"), "white": g["white"]["username"], "black": g["black"]["username"],
        "stats": {"w": side_stats(chess.WHITE), "b": side_stats(chess.BLACK)},
        "moves": moves, "puzzles": puzzles,
    }


def pending(user, classes=None, limit=None, sample=None):
    d = review_dir(user)
    games = [g for g in load_games(user, classes=classes) if not (d / f"{g['uuid']}.json").exists()]
    if sample:
        random.seed(11)
        games = random.sample(games, min(sample, len(games)))
    if limit:
        games = games[-limit:]
    return games


def run(user, workers=10, classes=None, limit=None, sample=None, progress=None):
    games = pending(user, classes, limit, sample)
    d = review_dir(user)
    total = len(games)
    if progress:
        progress(0, total)
    if not games:
        return 0
    done = 0
    with mp.Pool(min(workers, total)) as pool:
        for r in pool.imap_unordered(review_game, [(g, user) for g in games]):
            done += 1
            if "error" not in r:
                (d / f"{r['uuid']}.json").write_text(json.dumps(r, separators=(",", ":")), encoding="utf-8")
            else:
                print("  error", r)
            if progress:
                progress(done, total)
    return total


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("user")
    ap.add_argument("--workers", type=int, default=10)
    ap.add_argument("--limit", type=int)
    ap.add_argument("--sample", type=int, help="random sample of N games (used for Magnus)")
    ap.add_argument("--classes", default=None, help="comma list e.g. blitz,rapid")
    a = ap.parse_args()
    cls = tuple(a.classes.split(",")) if a.classes else None
    n = run(a.user, a.workers, cls, a.limit, a.sample,
            progress=lambda d, t: print(f"  {d}/{t}", flush=True) if d % 10 == 0 or d == t else None)
    print(f"reviewed {n} games")

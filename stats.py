"""Advanced Stats: compare a player's reviewed games with Magnus' reviewed sample."""
import json
from collections import Counter, defaultdict

from chesslib import ROOT

DRAWS = {"agreed", "repetition", "stalemate", "insufficient", "50move", "timevsinsufficient"}
HOW = {"checkmated": "checkmate", "resigned": "resigned", "timeout": "time",
       "abandoned": "abandoned", "lose": "other"}
THEME_LABEL = {
    "hung-piece": "Left a piece hanging", "missed-capture": "Missed a free capture",
    "allowed-fork": "Walked into a fork", "lost-material": "Allowed a tactic",
    "missed-tactic": "Missed a tactic", "missed-mate": "Missed checkmate",
    "allowed-mate": "Allowed checkmate", "ignored-threat": "Ignored opponent's threat",
    "positional": "Weaker plan / position",
}


def load_reviews(user):
    d = ROOT / "data" / "reviews" / user.lower()
    out = []
    for f in d.glob("*.json"):
        try:
            out.append(json.loads(f.read_text(encoding="utf-8")))
        except Exception:
            pass
    out.sort(key=lambda r: r.get("end_time") or 0)
    return out


def player_stats(reviews):
    if not reviews:
        return None
    res = Counter()
    won_by, lost_by = Counter(), Counter()
    acc, acc_tc = [], defaultdict(list)
    cls = Counter()
    themes = Counter()
    phase = Counter()
    my_moves = 0
    castled, castle_move, early_queen = 0, [], 0
    first_w, reply_e4, reply_d4 = Counter(), Counter(), Counter()
    fast, spent_bad, spent_ok = 0, [], []
    lengths = []
    rating = []
    for r in reviews:
        me = r["color"]
        mine = [m for m in r["moves"] if m["color"] == me]
        if r["result"] == "win":
            res["win"] += 1
            won_by[HOW.get(r["opp_result"], "other")] += 1
        elif r["result"] in DRAWS:
            res["draw"] += 1
        else:
            res["loss"] += 1
            lost_by[HOW.get(r["result"], "other")] += 1
        s = r["stats"][me]
        if s["accuracy"] is not None:
            acc.append(s["accuracy"])
            acc_tc[r["time_class"]].append(s["accuracy"])
        lengths.append(len(r["moves"]) // 2)
        if r.get("my_rating"):
            rating.append([r.get("end_time"), r["my_rating"], r["time_class"]])
        my_moves += len(mine)
        did_castle = False
        for m in mine:
            cls[m["cls"]] += 1
            move_no = m["ply"] // 2 + 1
            if m["cls"] in ("mistake", "miss", "blunder"):
                for t in m.get("themes", []):
                    themes[t] += 1
                phase["1-10" if move_no <= 10 else "11-20" if move_no <= 20 else "21-30" if move_no <= 30 else "31+"] += 1
            if m["san"].startswith("O-O") and not did_castle:
                did_castle = True
                castle_move.append(move_no)
            if m.get("spent") is not None:
                if m["spent"] < 2:
                    fast += 1
                (spent_bad if m["cls"] in ("mistake", "miss", "blunder") else spent_ok).append(m["spent"])
        castled += did_castle
        early_queen += any(m["san"].startswith("Q") and m["ply"] // 2 + 1 <= 5 for m in mine)
        mv = r["moves"]
        if me == "w" and mv:
            first_w[mv[0]["san"]] += 1
        if me == "b" and len(mv) > 1:
            if mv[0]["san"] == "e4":
                reply_e4[mv[1]["san"]] += 1
            elif mv[0]["san"] == "d4":
                reply_d4[mv[1]["san"]] += 1
    n = len(reviews)
    per100 = lambda c: round(100 * c / my_moves, 2) if my_moves else 0
    avg = lambda xs: round(sum(xs) / len(xs), 1) if xs else None
    return {
        "games": n, "results": dict(res), "won_by": dict(won_by), "lost_by": dict(lost_by),
        "accuracy": avg(acc), "accuracy_by_tc": {k: avg(v) for k, v in acc_tc.items()},
        "per100": {c: per100(cls[c]) for c in ("blunder", "mistake", "miss", "inaccuracy", "best")},
        "themes": {THEME_LABEL.get(k, k): v for k, v in themes.most_common()},
        "phase": dict(phase), "moves": my_moves,
        "castled_pct": round(100 * castled / n), "castle_move": avg(castle_move),
        "early_queen_pct": round(100 * early_queen / n),
        "fast_pct": round(100 * fast / my_moves) if my_moves else 0,
        "spent_on_bad": avg(spent_bad), "spent_on_ok": avg(spent_ok),
        "avg_length": avg(lengths),
        "first_move_white": dict(first_w.most_common(5)),
        "reply_e4": dict(reply_e4.most_common(5)), "reply_d4": dict(reply_d4.most_common(5)),
        "rating": rating,
    }


def advice(me, mg):
    """Top things to fix, in priority order, as coach sentences."""
    if not me:
        return []
    tips = []
    t = me["themes"]
    hung = t.get(THEME_LABEL["hung-piece"], 0) + t.get(THEME_LABEL["lost-material"], 0) + t.get(THEME_LABEL["allowed-fork"], 0)
    missed = t.get(THEME_LABEL["missed-capture"], 0) + t.get(THEME_LABEL["missed-tactic"], 0)
    if hung:
        tips.append({"title": "Blunder check before every move",
                     "text": f"{hung} of your mistakes left something to be captured. Before you click, ask: "
                             "\u201cafter this move, can any of my pieces be taken for free?\u201d"})
    if missed:
        tips.append({"title": "Look for free pieces first",
                     "text": f"You missed {missed} chances to win material. Every move, first scan: "
                             "checks, captures, threats \u2014 can I take something for free?"})
    if me["lost_by"].get("time", 0) >= 3:
        tips.append({"title": "Manage your clock",
                     "text": f"You lost {me['lost_by']['time']} games on time. In 10-minute games, aim to have "
                             "half your time left by move 20."})
    if mg and me["castled_pct"] < mg["castled_pct"] - 15:
        tips.append({"title": "Castle early",
                     "text": f"You castle in {me['castled_pct']}% of games; Magnus in {mg['castled_pct']}%. "
                             "Get your king safe in the first 10 moves."})
    if me["early_queen_pct"] > 25:
        tips.append({"title": "Don't bring the queen out early",
                     "text": f"You move your queen in the first 5 moves in {me['early_queen_pct']}% of games. "
                             "Develop knights and bishops first."})
    if me["spent_on_bad"] is not None and me["spent_on_ok"] and me["spent_on_bad"] <= me["spent_on_ok"]:
        tips.append({"title": "Slow down on critical moves",
                     "text": f"You spend about {me['spent_on_bad']}s on moves that turn out to be mistakes \u2014 "
                             "no longer than on normal moves. When pieces are being traded or attacked, take a few extra seconds."})
    return tips[:4]


def games_summary(reviews):
    """Newest-first list of games without move data (GET /api/games)."""
    out = []
    for r in reversed(reviews):
        s = {k: v for k, v in r.items() if k not in ("moves", "puzzles")}
        s["n_puzzles"] = len(r["puzzles"])
        s["my_blunders"] = r["stats"][r["color"]]["counts"]["blunder"]
        out.append(s)
    return out


def my_puzzles(reviews, progress=None):
    """All puzzles made from the player's mistakes, newest game first (GET /api/puzzles/mine)."""
    progress = progress or {}
    out = []
    for r in reversed(reviews):
        for pz in r["puzzles"]:
            out.append({**pz, "game": {"opp": r["opp"], "result": r["result"], "color": r["color"],
                                       "uuid": r["uuid"], "end_time": r["end_time"]},
                        "progress": progress.get(pz["id"])})
    return out


def compute(user):
    me = player_stats(load_reviews(user))
    mg = player_stats(load_reviews("MagnusCarlsen"))
    if mg:
        mg.pop("rating", None)
    return {"me": me, "magnus": mg, "advice": advice(me, mg)}


if __name__ == "__main__":
    import sys
    print(json.dumps(compute(sys.argv[1] if len(sys.argv) > 1 else "RobbieKieran"), indent=1)[:4000])

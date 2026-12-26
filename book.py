"""Magnus opening book: for every position in the first 15 moves of his blitz/rapid
games, count which move he (or his opponent) played and how it scored.

Output: data/magnus_book.json  { "<fen key>": {"m": {"e2e4": [games, magnus_score_sum], ...}} }
Only positions where Magnus is to move are kept (that's "what would Magnus play").
"""
import json

import chess

from chesslib import ROOT, load_games, parse, user_color

MAX_PLY = 30
OUT = ROOT / "data" / "magnus_book.json"


def key(board: chess.Board) -> str:
    # placement + turn + castling + ep: ignore move counters so transpositions match
    return " ".join(board.fen().split(" ")[:4])


def build():
    book = {}
    n = 0
    for g in load_games("MagnusCarlsen"):
        game = parse(g)
        if game is None:
            continue
        me = user_color(g, "MagnusCarlsen")
        res = g["white"]["result"] if me else g["black"]["result"]
        score = 1.0 if res == "win" else 0.5 if res in ("agreed", "repetition", "stalemate", "insufficient",
                                                          "50move", "timevsinsufficient") else 0.0
        b = game.board()
        for i, node in enumerate(game.mainline()):
            if i >= MAX_PLY:
                break
            if b.turn == me:
                e = book.setdefault(key(b), {})
                s = e.setdefault(node.move.uci(), [0, 0.0])
                s[0] += 1
                s[1] += score
            b.push(node.move)
        n += 1
    # drop one-off positions deep in the opening to keep the file small
    book = {k: v for k, v in book.items() if sum(x[0] for x in v.values()) >= 2}
    OUT.write_text(json.dumps(book, separators=(",", ":")), encoding="utf-8")
    print(f"book: {len(book)} positions from {n} games -> {OUT}")
    return book


def load():
    if not OUT.exists():
        return build()
    return json.loads(OUT.read_text(encoding="utf-8"))


def lookup(book, board: chess.Board):
    e = book.get(key(board))
    if not e:
        return []
    total = sum(v[0] for v in e.values())
    out = []
    for uci, (cnt, sc) in sorted(e.items(), key=lambda kv: -kv[1][0]):
        mv = chess.Move.from_uci(uci)
        if mv in board.legal_moves:
            out.append({"uci": uci, "san": board.san(mv), "games": cnt,
                        "pct": round(100 * cnt / total), "score": round(100 * sc / cnt)})
    return out


if __name__ == "__main__":
    build()

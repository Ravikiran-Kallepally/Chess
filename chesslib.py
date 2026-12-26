"""Shared helpers: loading games, running Stockfish, scoring moves."""
import glob
import io
import json
import math
from pathlib import Path

import chess
import chess.engine
import chess.pgn

ROOT = Path(__file__).parent


def _find_stockfish():
    import os
    import shutil
    for cand in (os.environ.get("STOCKFISH"), ROOT / "tools" / "stockfish.exe", ROOT / "tools" / "stockfish",
                 shutil.which("stockfish"), "/usr/games/stockfish"):
        if cand and Path(cand).exists():
            return str(cand)
    raise FileNotFoundError("Stockfish not found: put it in tools/ or set STOCKFISH=/path/to/stockfish")


STOCKFISH = _find_stockfish()
MATE = 10000  # centipawn value used for "mate"
PIECE_VALUE = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9, chess.KING: 0}
PIECE_NAME = {chess.PAWN: "pawn", chess.KNIGHT: "knight", chess.BISHOP: "bishop",
              chess.ROOK: "rook", chess.QUEEN: "queen", chess.KING: "king"}


def load_games(user, classes=("blitz", "rapid"), rules="chess"):
    """Yield raw chess.com game dicts for a user, oldest first."""
    for f in sorted(glob.glob(str(ROOT / "data" / user.lower() / "*.json"))):
        for g in json.loads(Path(f).read_text(encoding="utf-8"))["games"]:
            if g.get("rules") == rules and (classes is None or g.get("time_class") in classes):
                yield g


def parse(g):
    return chess.pgn.read_game(io.StringIO(g["pgn"]))


def user_color(g, user):
    return chess.WHITE if g["white"]["username"].lower() == user.lower() else chess.BLACK


def open_engine(threads=1, hash_mb=64):
    eng = chess.engine.SimpleEngine.popen_uci(STOCKFISH)
    eng.configure({"Threads": threads, "Hash": hash_mb})
    return eng


def cp(score: chess.engine.PovScore, pov: chess.Color) -> int:
    """Centipawns from `pov`'s side, mates mapped to +-MATE, clipped."""
    v = score.pov(pov).score(mate_score=MATE)
    return max(-MATE, min(MATE, v))


def win_pct(c: int) -> float:
    """Lichess' centipawn -> win-chance curve (0..100)."""
    c = max(-1500, min(1500, c))
    return 50 + 50 * (2 / (1 + math.exp(-0.00368208 * c)) - 1)


def material(board: chess.Board, color: chess.Color) -> int:
    return sum(PIECE_VALUE[p.piece_type] for p in board.piece_map().values() if p.color == color)


def score_all_moves(eng, board: chess.Board, depth=10):
    """Evaluate every legal move. Returns list of dicts sorted best-first:
    {uci, san, cp (mover's pov after the move), reply_san, reply_uci, pv (san list)}"""
    n = board.legal_moves.count()
    infos = eng.analyse(board, chess.engine.Limit(depth=depth), multipv=n)
    mover = board.turn
    out = []
    for info in infos:
        pv = info.get("pv") or []
        if not pv:
            continue
        b = board.copy()
        sans = []
        for m in pv[:6]:
            sans.append(b.san(m))
            b.push(m)
        out.append({
            "uci": pv[0].uci(),
            "san": sans[0],
            "cp": cp(info["score"], mover),
            "reply": sans[1] if len(sans) > 1 else None,
            "reply_uci": pv[1].uci() if len(pv) > 1 else None,
            "pv": sans,
        })
    # Engines occasionally omit a move at low depth; fill it in so every legal move is scorable.
    seen = {m["uci"] for m in out}
    for m in board.legal_moves:
        if m.uci() not in seen:
            b = board.copy(); san = b.san(m); b.push(m)
            info = eng.analyse(b, chess.engine.Limit(depth=max(6, depth - 3)))
            pv = info.get("pv") or []
            out.append({"uci": m.uci(), "san": san, "cp": cp(info["score"], mover),
                        "reply": b.san(pv[0]) if pv else None,
                        "reply_uci": pv[0].uci() if pv else None, "pv": [san]})
    out.sort(key=lambda x: -x["cp"])
    return out


def threat(eng, board: chess.Board, depth=8):
    """What would the opponent do if it were their move? (null-move threat)
    Returns (gain_cp for opponent vs current eval, threat_san) or (0, None)."""
    if board.is_check():
        return 0, None
    b = board.copy(stack=False)
    b.turn = not b.turn  # "pass" without a null move in the history
    b.ep_square = None
    if not b.is_valid():
        return 0, None
    info = eng.analyse(b, chess.engine.Limit(depth=depth))
    pv = info.get("pv") or []
    if not pv or not (b.is_capture(pv[0]) or b.gives_check(pv[0])):
        return 0, None  # only concrete threats (captures / checks) are worth teaching
    return cp(info["score"], b.turn), b.san(pv[0])


def describe_capture(board: chess.Board, move: chess.Move):
    """'knight' if move captures a knight, etc."""
    if board.is_en_passant(move):
        return "pawn"
    p = board.piece_at(move.to_square)
    return PIECE_NAME[p.piece_type] if p else None

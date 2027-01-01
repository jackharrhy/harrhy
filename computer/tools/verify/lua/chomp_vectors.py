"""Enumerate the positions of the two-player cabinet using Hobson's original code."""

import json
from reference.chomp import Canvas


def encode(board):
    return sum(line.count(" ") << (3 * row) for row, line in enumerate(board._buffer))


def positions():
    pending = [Canvas(7, 5)]
    seen = set()
    while pending:
        board = pending.pop()
        initial = encode(board)
        if initial in seen:
            continue
        seen.add(initial)
        moves = []
        for row in range(1, 6):
            for column in range(1, 8):
                child = Canvas(7, 5)
                child._buffer = [line[:] for line in board._buffer]
                result = child.chomp(row, column)
                if result == "Empty":
                    moves.append(initial)
                elif result == "Poison":
                    moves.append(initial | (1 << 16))
                else:
                    pending.append(child)
                    moves.append(encode(child) | (1 << 15))
        yield initial, moves


print(json.dumps(list(positions())))

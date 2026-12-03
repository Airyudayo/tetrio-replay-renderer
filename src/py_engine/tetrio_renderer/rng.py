"""TETR.IO MINSTD PRNG and bag randomizer implementations."""

from __future__ import annotations

from tetrio_renderer.models import TETROMINOS


class TetrioRNG:
    """MINSTD Lehmer PRNG matching TETR.IO's piece generator.

    Parameters:
        a = 16807
        m = 2147483647 (2^31 - 1)
    """

    MODULUS = 2147483647
    MULTIPLIER = 16807

    def __init__(self, seed: int) -> None:
        t = int(seed) % self.MODULUS
        if t <= 0:
            t += self.MODULUS - 1
        self._state = t

    def next_int(self) -> int:
        """Advance state and return next integer in [1, 2147483646]."""
        self._state = (self.MULTIPLIER * self._state) % self.MODULUS
        return self._state

    def next_float(self) -> float:
        """Return a float in [0.0, 1.0)."""
        return (self.next_int() - 1) / (self.MODULUS - 1)

    def shuffle(self, items: list[str]) -> list[str]:
        """In-place Fisher-Yates shuffle matching TETR.IO."""
        for i in range(len(items) - 1, 0, -1):
            r = int(self.next_float() * (i + 1))
            items[i], items[r] = items[r], items[i]
        return items


class PieceBagGenerator:
    """Piece queue generator supporting 7-bag, 14-bag, classic, and pairs."""

    def __init__(self, seed: int, bag_type: str = "7-bag") -> None:
        self.rng = TetrioRNG(seed)
        self.bag_type = (bag_type or "7-bag").lower()
        self.queue: list[str] = []
        self._last_piece: str | None = None

    def _refill(self) -> None:
        if self.bag_type in ("14-bag", "14bag"):
            bag = list(TETROMINOS) * 2
            self.rng.shuffle(bag)
            self.queue.extend(bag)
        elif self.bag_type == "classic":
            for _ in range(7):
                idx = int(self.rng.next_float() * len(TETROMINOS))
                piece = TETROMINOS[idx]
                if piece == self._last_piece:
                    idx = int(self.rng.next_float() * len(TETROMINOS))
                    piece = TETROMINOS[idx]
                self._last_piece = piece
                self.queue.append(piece)
        elif self.bag_type == "pairs":
            bag = list(TETROMINOS)
            self.rng.shuffle(bag)
            for p in bag[:3]:
                self.queue.extend([p, p])
        else:
            # Default: standard TETR.IO 7-bag
            bag = list(TETROMINOS)
            self.rng.shuffle(bag)
            self.queue.extend(bag)

    def pop(self) -> str:
        """Pop the next piece from the queue."""
        if not self.queue:
            self._refill()
        return self.queue.pop(0)

    def peek(self, count: int = 5) -> list[str]:
        """Peek at the next `count` upcoming pieces."""
        while len(self.queue) < count:
            self._refill()
        return self.queue[:count]


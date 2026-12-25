"""Plain-Python domino rules, written separately from the batched engine to check it."""
from domino.tiles import TABLE_SEATS, TILE_INDEX, TILES, hand_size


class Reference:
    def __init__(self, variant, table, deck, starter):
        self.variant, self.table = variant, table
        self.n, hs = TABLE_SEATS[table], hand_size(variant, table)
        deck = [TILES[t] for t in deck]
        self.hands = [deck[s * hs:(s + 1) * hs] for s in range(self.n)]
        self.yard = deck[self.n * hs:]
        self.line = []  # oriented tiles, left to right
        self.cur = starter
        self.points = [0] * self.n
        self.winner, self.over = None, False
        self.history = []

    def ends(self):
        return self.line[0][0], self.line[-1][1]

    def fits(self, tile):
        return not self.line or any(e in tile for e in self.ends())

    def count(self):
        if len(self.line) == 1:
            return sum(self.line[0])
        l, r = self.line[0], self.line[-1]
        return (l[0] * (2 if l[0] == l[1] else 1)) + (r[1] * (2 if r[0] == r[1] else 1))

    def play(self, tile, side):
        self.hands[self.cur].remove(tile)
        a, b = tile
        if not self.line:
            self.line = [tile]
        elif side == 0:
            self.line.insert(0, (a, b) if b == self.line[0][0] else (b, a))
        else:
            self.line.append((a, b) if a == self.line[-1][1] else (b, a))
        for (_, x), (y, _) in zip(self.line, self.line[1:]):
            assert x == y, "line does not match up"
        if self.variant == 2 and self.count() % 5 == 0:
            self.points[self.cur] += self.count()
        if not self.hands[self.cur]:
            return self.finish(self.cur)
        passes = 0
        while passes < self.n:
            self.cur = (self.cur + 1) % self.n
            while not any(map(self.fits, self.hands[self.cur])) and self.variant != 1 and self.yard:
                self.hands[self.cur].append(self.yard.pop(0))
            if any(map(self.fits, self.hands[self.cur])):
                return
            passes += 1
        self.finish(None)

    def finish(self, out):
        self.over = True
        pips = [sum(map(sum, h)) for h in self.hands]
        if self.table == 3:
            team = [pips[0] + pips[2], pips[1] + pips[3]]
            if out is not None:
                self.winner, pts = out, team[1 - out % 2]
            elif team[0] == team[1]:
                return
            else:
                t = 0 if team[0] < team[1] else 1
                self.winner = t if pips[t] <= pips[t + 2] else t + 2
                pts = abs(team[0] - team[1])
        elif out is not None:
            self.winner, pts = out, sum(pips)
        else:
            low = min(pips)
            if pips.count(low) > 1:
                return
            self.winner, pts = pips.index(low), sum(pips) - 2 * low
        if self.variant == 2:
            pts = 5 * ((pts + 2) // 5)
        self.points[self.winner] += pts

    def ids(self, seat):
        return {TILE_INDEX[t] for t in self.hands[seat]}

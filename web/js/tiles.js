// Double-six tile tables. Order matches domino/tiles.py.
export const TILES = [];
for (let a = 0; a < 7; a++) for (let b = a; b < 7; b++) TILES.push([a, b]);
export const PIPS = TILES.map(([a, b]) => a + b);
export const HAS = Array.from({ length: 8 }, (_, s) => TILES.map(([a, b]) => a === s || b === s));

export const DRAW = 0, BLOCK = 1, FIVES = 2;
export const DUEL = 0, THREE = 1, FOUR = 2, TEAMS = 3;
export const VARIANTS = ['draw', 'block', 'fives'];
export const TABLES = ['1v1', '3p', '4p', '2v2'];
export const SEATS = [2, 3, 4, 4];
export const REWARD_SCALE = [25, 40, 60, 40];
export const UNKNOWN = 28;

// A move is one number: tile * 2 + side for the left (0) and right (1) end, as in Python. The two ends
// above (2) and below (3) the first double, which only the browser game has, follow 56 later.
export const moveOf = (tile, side) => tile * 2 + (side & 1) + (side > 1 ? 56 : 0);
export const tileOf = (move) => (move % 56) >> 1;
export const endOf = (move) => (move & 1) + (move > 55 ? 2 : 0);

export const handSize = (variant, table) => (table === DUEL || variant === BLOCK ? 7 : 5);

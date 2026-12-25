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

export const handSize = (variant, table) => (table === DUEL || variant === BLOCK ? 7 : 5);

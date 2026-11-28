// A level's top-50 file and the pure logic for merging a new score into it.
// No I/O here, so it can be tested directly.

export const TOP_N = 50;

export interface Entry {
	id: string; // random player ID
	name: string; // display name (anonymous tag for the pre-release)
	score: number;
	app: string; // game version that posted it
	at: string; // ISO time the score was accepted
}

export interface Board {
	gen: number; // level-generator version
	level: number;
	updated: string;
	top: Entry[]; // best first; one entry per player
}

export function emptyBoard(gen: number, level: number, now: string): Board {
	return { gen, level, updated: now, top: [] };
}

export interface MergeResult {
	board: Board; // the new file contents (same object as the input when unchanged)
	changed: boolean; // whether the file needs writing
	rank: number | null; // the player's 1-based rank afterwards, or null if outside the top N
	improved: boolean; // whether this score beat the player's previous entry (or is new to the list)
}

// Merge `entry` into `board`: a player keeps only their best score; ties rank the earlier score
// higher; the list is trimmed to TOP_N. A player who changed their name gets it updated in place
// even when the score doesn't improve.
export function mergeScore(board: Board, entry: Entry, now: string): MergeResult {
	const prev = board.top.findIndex((e) => e.id === entry.id);
	if (prev >= 0 && board.top[prev].score >= entry.score) {
		if (board.top[prev].name === entry.name) return { board, changed: false, rank: prev + 1, improved: false };
		const top = board.top.map((e, i) => (i === prev ? { ...e, name: entry.name } : e));
		return { board: { ...board, updated: now, top }, changed: true, rank: prev + 1, improved: false };
	}
	const rest = board.top.filter((e) => e.id !== entry.id);
	// Insert after every entry with an equal or higher score (earlier scores win ties).
	let pos = rest.findIndex((e) => e.score < entry.score);
	if (pos < 0) pos = rest.length;
	if (pos >= TOP_N) {
		return { board, changed: false, rank: null, improved: false };
	}
	const top = [...rest.slice(0, pos), entry, ...rest.slice(pos)].slice(0, TOP_N);
	return {
		board: { gen: board.gen, level: board.level, updated: now, top },
		changed: true,
		rank: pos + 1,
		improved: true,
	};
}

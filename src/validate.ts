// Checks on a posted score. Pre-release scores are not verified against a replay; these only
// reject malformed or impossible values.

import { PLAYER_ID } from "./token";

// Loose ceiling that survives generator changes: a 20x20 cube holds at most 6*400/2 = 1200
// arrows (each at least 2 cells), and the best case is all of them in one combo:
// 10 * (1 + 2 + ... + 1200).
const MAX_ARROWS = 1200;
export const MAX_SCORE = (10 * MAX_ARROWS * (MAX_ARROWS + 1)) / 2;
export const MAX_GEN = 9999;
export const MAX_LEVEL = 1_000_000;
export const MAX_REPLAY_BYTES = 16 * 1024;
export const MAX_BODY_BYTES = 32 * 1024;

export interface ScorePost {
	id: string;
	token: string;
	gen: number;
	level: number;
	score: number;
	app: string;
	name?: string; // arcade-style initials: exactly 3 letters A-Z
	replay?: unknown;
}

function isInt(v: unknown, min: number, max: number): v is number {
	return typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
}

// Returns the cleaned post, or an error message.
export function parseScorePost(body: unknown): ScorePost | string {
	if (typeof body !== "object" || body === null || Array.isArray(body)) return "body must be a JSON object";
	const b = body as Record<string, unknown>;
	if (typeof b.id !== "string" || !PLAYER_ID.test(b.id)) return "bad id";
	if (typeof b.token !== "string" || b.token.length > 64) return "bad token";
	if (!isInt(b.gen, 1, MAX_GEN)) return "bad gen";
	if (!isInt(b.level, 1, MAX_LEVEL)) return "bad level";
	if (!isInt(b.score, 1, MAX_SCORE)) return "bad score";
	if (typeof b.app !== "string" || !/^[0-9A-Za-z.+-]{1,32}$/.test(b.app)) return "bad app";
	const post: ScorePost = { id: b.id, token: b.token, gen: b.gen, level: b.level, score: b.score, app: b.app };
	if (b.name !== undefined) {
		if (typeof b.name !== "string" || !NAME.test(b.name)) return "bad name";
		post.name = b.name;
	}
	if (b.replay !== undefined) {
		if (new TextEncoder().encode(JSON.stringify(b.replay)).length > MAX_REPLAY_BYTES) return "replay too large";
		post.replay = b.replay;
	}
	return post;
}

// Player initials, like old arcade games.
export const NAME = /^[A-Z]{3}$/;

// Display tag for a player who hasn't set initials.
export function anonName(id: string): string {
	return "anon-" + id.slice(0, 4);
}

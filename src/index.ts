// Exit Line rankings service (Cloudflare Worker).
//
//   POST /v1/players  -> { id, token }            register an anonymous player
//   POST /v1/scores   { id, token, gen, level, score, app, name?, replay? }
//                     -> { rank, improved }       rank is null outside the top 50
//
// Leaderboards are public static files in the SCORES bucket, served at
// https://scores.exit-line.net/v{gen}/{level}.json (see README.md).

import { emptyBoard, mergeScore, type Board, type Entry } from "./leaderboard";
import { checkToken, newPlayerId, signToken } from "./token";
import { anonName, MAX_BODY_BYTES, parseScorePost, type ScorePost } from "./validate";

export interface Env {
	SCORES: R2Bucket;
	REPLAYS: R2Bucket;
	TOKEN_SECRET: string;
	SCORE_LIMITER?: RateLimit;
	REGISTER_LIMITER?: RateLimit;
}

const WRITE_TRIES = 8; // optimistic-concurrency retries when posts race on one level file
const CACHE_CONTROL = "public, max-age=60"; // new scores show up within about a minute

function json(status: number, body: unknown): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json", "cache-control": "no-store" },
	});
}

function boardKey(gen: number, level: number): string {
	return `v${gen}/${level}.json`;
}

function isBoard(v: unknown, gen: number, level: number): v is Board {
	const b = v as Board;
	return typeof b === "object" && b !== null && b.gen === gen && b.level === level && Array.isArray(b.top);
}

async function readBody(req: Request): Promise<unknown | Response> {
	const len = Number(req.headers.get("content-length") ?? "0");
	if (len > MAX_BODY_BYTES) return json(413, { error: "body too large" });
	const text = await req.text();
	if (text.length > MAX_BODY_BYTES) return json(413, { error: "body too large" });
	try {
		return JSON.parse(text);
	} catch {
		return json(400, { error: "body must be JSON" });
	}
}

async function registerPlayer(req: Request, env: Env): Promise<Response> {
	// Keyed by IP only for the in-memory rate counter; the IP is never stored.
	const ip = req.headers.get("cf-connecting-ip") ?? "unknown";
	if (env.REGISTER_LIMITER && !(await env.REGISTER_LIMITER.limit({ key: ip })).success) {
		return json(429, { error: "too many requests" });
	}
	const id = newPlayerId();
	return json(201, { id, token: await signToken(env.TOKEN_SECRET, id) });
}

async function postScore(req: Request, env: Env): Promise<Response> {
	const body = await readBody(req);
	if (body instanceof Response) return body;
	const post = parseScorePost(body);
	if (typeof post === "string") return json(400, { error: post });
	if (!(await checkToken(env.TOKEN_SECRET, post.id, post.token))) return json(401, { error: "bad token" });
	if (env.SCORE_LIMITER && !(await env.SCORE_LIMITER.limit({ key: post.id })).success) {
		return json(429, { error: "too many requests" });
	}

	const key = boardKey(post.gen, post.level);
	for (let attempt = 0; attempt < WRITE_TRIES; attempt++) {
		// After losing a race, wait a short random time so racing posts spread out. Waiting
		// doesn't count toward the Worker's CPU time.
		if (attempt > 0) await new Promise((r) => setTimeout(r, Math.random() * 30 * attempt));
		const now = new Date().toISOString();
		const obj = await env.SCORES.get(key);
		let board: Board;
		if (obj) {
			let parsed: unknown;
			try {
				parsed = await obj.json();
			} catch {
				parsed = null;
			}
			// Never overwrite a file we can't read: that would wipe the leaderboard.
			if (!isBoard(parsed, post.gen, post.level)) return json(500, { error: "leaderboard file unreadable" });
			board = parsed;
		} else {
			board = emptyBoard(post.gen, post.level, now);
		}

		const entry: Entry = { id: post.id, name: post.name ?? anonName(post.id), score: post.score, app: post.app, at: now };
		const result = mergeScore(board, entry, now);
		if (!result.changed) return json(200, { rank: result.rank, improved: false });

		// Write only if nobody else changed the file since we read it (or, for a new file, if it
		// still doesn't exist); otherwise re-read and merge again.
		const written = await env.SCORES.put(key, JSON.stringify(result.board), {
			httpMetadata: { contentType: "application/json", cacheControl: CACHE_CONTROL },
			onlyIf: obj ? { etagMatches: obj.etag } : new Headers({ "if-none-match": "*" }),
		});
		if (written) {
			if (!result.improved) return json(200, { rank: result.rank, improved: false }); // name change only
			try {
				await saveReplay(env, post, now, board, result.board);
			} catch (err) {
				console.error("replay save failed", err); // the score itself is already saved
			}
			return json(200, { rank: result.rank, improved: true });
		}
	}
	return json(503, { error: "busy, try again" });
}

// Keep the replay for each top-50 entry (private bucket) and drop replays of players who fell out.
async function saveReplay(env: Env, post: ScorePost, at: string, before: Board, after: Board) {
	const dir = `v${post.gen}/${post.level}/`;
	if (post.replay !== undefined) {
		await env.REPLAYS.put(dir + post.id + ".json", JSON.stringify({ score: post.score, app: post.app, at, replay: post.replay }), {
			httpMetadata: { contentType: "application/json" },
		});
	} else {
		await env.REPLAYS.delete(dir + post.id + ".json"); // an older replay no longer matches this score
	}
	const kept = new Set(after.top.map((e) => e.id));
	const dropped = before.top.filter((e) => !kept.has(e.id)).map((e) => dir + e.id + ".json");
	if (dropped.length) await env.REPLAYS.delete(dropped);
}

export default {
	async fetch(req: Request, env: Env): Promise<Response> {
		const { pathname } = new URL(req.url);
		if (!env.TOKEN_SECRET) return json(503, { error: "not configured" });
		const route = (method: string, handler: () => Promise<Response>) =>
			req.method === method ? handler() : Promise.resolve(json(405, { error: "method not allowed" }));
		switch (pathname) {
			case "/v1/players":
				return route("POST", () => registerPlayer(req, env));
			case "/v1/scores":
				return route("POST", () => postScore(req, env));
			case "/":
				return json(200, { service: "exit-line-svc", scores: "https://scores.exit-line.net/v{gen}/{level}.json" });
			default:
				return json(404, { error: "not found" });
		}
	},
} satisfies ExportedHandler<Env>;

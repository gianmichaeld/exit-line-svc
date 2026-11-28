import { env, reset, SELF } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import { TOP_N } from "../src/leaderboard";
import { newPlayerId, signToken } from "../src/token";
import { MAX_SCORE } from "../src/validate";

const API = "https://api.exit-line.net";

afterEach(() => reset());

// Players made directly with the test secret, so tests don't trip the registration rate limit.
async function player() {
	const id = newPlayerId();
	return { id, token: await signToken(env.TOKEN_SECRET, id) };
}

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
	return SELF.fetch(API + path, {
		method: "POST",
		headers: { "content-type": "application/json", ...headers },
		body: typeof body === "string" ? body : JSON.stringify(body),
	});
}

async function submit(p: { id: string; token: string }, score: number, extra: Record<string, unknown> = {}) {
	const res = await post("/v1/scores", { ...p, gen: 1, level: 1, score, app: "0.4.1", name: "AAA", ...extra });
	return { status: res.status, body: (await res.json()) as any };
}

async function file(gen = 1, level = 1) {
	const obj = await env.SCORES.get(`v${gen}/${level}.json`);
	return obj ? { obj, data: (await obj.json()) as any } : null;
}

describe("registration", () => {
	it("returns an id and a token that the score endpoint accepts", async () => {
		const res = await post("/v1/players", {}, { "cf-connecting-ip": "203.0.113.1" });
		expect(res.status).toBe(201);
		const p = (await res.json()) as { id: string; token: string };
		expect(p.id).toMatch(/^[0-9a-f]{32}$/);
		expect((await submit(p, 100)).status).toBe(200);
	});
});

describe("posting scores", () => {
	it("creates the level file with the right path, entry and headers", async () => {
		const p = await player();
		const r = await submit(p, 120, { gen: 7, level: 3 });
		expect(r).toEqual({ status: 200, body: { rank: 1, improved: true } });
		const f = await file(7, 3);
		expect(f!.data).toMatchObject({ gen: 7, level: 3, top: [{ id: p.id, name: "AAA", score: 120, app: "0.4.1" }] });
		expect(f!.obj.httpMetadata).toMatchObject({ contentType: "application/json", cacheControl: "public, max-age=60" });
		expect(await file(1, 3)).toBeNull(); // generator versions are separate leaderboards
	});

	it("shows initials when given, and updates them", async () => {
		const p = await player();
		await submit(p, 100, { name: "ABC" });
		expect((await file())!.data.top[0].name).toBe("ABC");
		expect((await submit(p, 50, { name: "XYZ" })).body).toEqual({ rank: 1, improved: false });
		expect((await file())!.data.top[0]).toMatchObject({ name: "XYZ", score: 100 });
	});

	it("accepts 2-letter initials", async () => {
		const p = await player();
		expect((await submit(p, 100, { name: "JD" })).status).toBe(200);
		expect((await file())!.data.top[0].name).toBe("JD");
	});

	it("keeps a player's best and reports ranks", async () => {
		const [a, b] = [await player(), await player()];
		expect((await submit(a, 300)).body).toEqual({ rank: 1, improved: true });
		expect((await submit(b, 200)).body).toEqual({ rank: 2, improved: true });
		expect((await submit(b, 100)).body).toEqual({ rank: 2, improved: false });
		expect((await submit(b, 400)).body).toEqual({ rank: 1, improved: true });
		expect((await file())!.data.top.map((e: any) => [e.id, e.score])).toEqual([[b.id, 400], [a.id, 300]]);
	});

	it(`keeps only the top ${TOP_N}`, async () => {
		for (let i = 0; i < TOP_N; i++) await submit(await player(), 1000 + i);
		const low = await submit(await player(), 5);
		expect(low.body).toEqual({ rank: null, improved: false });
		expect((await file())!.data.top).toHaveLength(TOP_N);
	});

	it("doesn't lose scores when posts for one level race", async () => {
		const players = await Promise.all(Array.from({ length: 20 }, player));
		const results = await Promise.all(players.map((p, i) => submit(p, 100 + i)));
		expect(results.every((r) => r.status === 200)).toBe(true);
		const top = (await file())!.data.top;
		expect(top).toHaveLength(20);
		expect(top.map((e: any) => e.score)).toEqual(players.map((_, i) => 100 + i).reverse());
	});

	it("stores replays privately and drops them when a player falls out", async () => {
		const p = await player();
		await submit(p, 10, { replay: { taps: [[0, 1.5]] } });
		const rep = await env.REPLAYS.get(`v1/1/${p.id}.json`);
		expect(await rep!.json()).toMatchObject({ score: 10, app: "0.4.1", replay: { taps: [[0, 1.5]] } });
		for (let i = 0; i < TOP_N; i++) await submit(await player(), 1000 + i);
		expect(await env.REPLAYS.get(`v1/1/${p.id}.json`)).toBeNull();
	});

	it("never overwrites a leaderboard file it can't read", async () => {
		await env.SCORES.put("v1/1.json", "not json");
		const r = await submit(await player(), 100);
		expect(r.status).toBe(500);
		expect(await (await env.SCORES.get("v1/1.json"))!.text()).toBe("not json");
	});
});

describe("rejections", () => {
	it("rejects a bad or borrowed token", async () => {
		const [a, b] = [await player(), await player()];
		expect((await submit({ id: a.id, token: b.token }, 100)).status).toBe(401);
		expect((await submit({ id: a.id, token: "x" }, 100)).status).toBe(401);
		expect(await file()).toBeNull();
	});

	it.each([
		["score 0", { score: 0 }],
		["fractional score", { score: 10.5 }],
		["score above the cap", { score: MAX_SCORE + 1 }],
		["score as text", { score: "100" }],
		["level 0", { level: 0 }],
		["missing gen", { gen: undefined }],
		["bad app version", { app: "<script>" }],
		["huge replay", { replay: "x".repeat(17 * 1024) }],
		["missing initials", { name: undefined }],
		["lowercase initials", { name: "abc" }],
		["4-letter initials", { name: "ABCD" }],
		["1-letter initials", { name: "A" }],
		["initials with a space", { name: "AB " }],
		["initials with a digit", { name: "AB1" }],
	])("rejects %s", async (_, extra) => {
		expect((await submit(await player(), 100, extra)).status).toBe(400);
	});

	it("rejects bodies that aren't JSON objects", async () => {
		expect((await post("/v1/scores", "nope")).status).toBe(400);
		expect((await post("/v1/scores", [1, 2])).status).toBe(400);
		expect((await post("/v1/scores", "x".repeat(40 * 1024))).status).toBe(413);
	});

	it("rate-limits score posts per player", async () => {
		const p = await player();
		const statuses = [];
		for (let i = 0; i < 12; i++) statuses.push((await submit(p, 100 + i)).status);
		expect(statuses).toContain(429);
	});

	it("answers unknown paths and methods", async () => {
		expect((await SELF.fetch(API + "/nope")).status).toBe(404);
		expect((await SELF.fetch(API + "/v1/scores")).status).toBe(405);
	});
});

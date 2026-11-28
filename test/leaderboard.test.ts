import { describe, expect, it } from "vitest";
import { emptyBoard, mergeScore, TOP_N, type Board, type Entry } from "../src/leaderboard";

const T = "2026-11-28T00:00:00.000Z";
const e = (id: string, score: number): Entry => ({ id, name: "anon-" + id, score, app: "0.4.1", at: T });
const board = (...entries: Entry[]): Board => ({ ...emptyBoard(1, 1, T), top: entries });

describe("mergeScore", () => {
	it("puts the first score at rank 1", () => {
		const r = mergeScore(emptyBoard(1, 1, T), e("a", 100), T);
		expect(r).toMatchObject({ changed: true, rank: 1, improved: true });
		expect(r.board.top.map((x) => x.id)).toEqual(["a"]);
	});

	it("orders by score, highest first", () => {
		const r = mergeScore(board(e("a", 300), e("b", 100)), e("c", 200), T);
		expect(r.rank).toBe(2);
		expect(r.board.top.map((x) => x.id)).toEqual(["a", "c", "b"]);
	});

	it("ranks an equal score below the earlier one", () => {
		const r = mergeScore(board(e("a", 200), e("b", 100)), e("c", 200), T);
		expect(r.rank).toBe(2);
		expect(r.board.top.map((x) => x.id)).toEqual(["a", "c", "b"]);
	});

	it("keeps only a player's best score", () => {
		const start = board(e("a", 300), e("b", 200));
		const worse = mergeScore(start, e("b", 150), T);
		expect(worse).toMatchObject({ changed: false, rank: 2, improved: false });
		expect(worse.board).toBe(start);
		const same = mergeScore(start, e("b", 200), T);
		expect(same).toMatchObject({ changed: false, rank: 2, improved: false });
		const better = mergeScore(start, e("b", 400), T);
		expect(better).toMatchObject({ changed: true, rank: 1, improved: true });
		expect(better.board.top.map((x) => [x.id, x.score])).toEqual([["b", 400], ["a", 300]]);
	});

	it("updates a player's name without a better score", () => {
		const start = board(e("a", 300), { ...e("b", 200), name: "OLD" });
		const r = mergeScore(start, { ...e("b", 100), name: "NEW" }, T);
		expect(r).toMatchObject({ changed: true, rank: 2, improved: false });
		expect(r.board.top[1]).toMatchObject({ id: "b", name: "NEW", score: 200 });
	});

	it(`trims to the top ${TOP_N}`, () => {
		const full = board(...Array.from({ length: TOP_N }, (_, i) => e("p" + i, 1000 - i)));
		const low = mergeScore(full, e("x", 1), T);
		expect(low).toMatchObject({ changed: false, rank: null, improved: false });
		const tie = mergeScore(full, e("x", 1000 - (TOP_N - 1)), T); // ties the last place: loses
		expect(tie.rank).toBeNull();
		const high = mergeScore(full, e("x", 5000), T);
		expect(high.rank).toBe(1);
		expect(high.board.top).toHaveLength(TOP_N);
		expect(high.board.top.at(-1)!.id).toBe("p" + (TOP_N - 2));
	});
});

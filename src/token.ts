// Player IDs and tokens. A token is HMAC-SHA256(TOKEN_SECRET, id), so the server can check it
// without storing anything. Knowing a player's ID (it's public in the score files) doesn't give
// you their token.

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
	let s = "";
	for (const b of bytes) s += String.fromCharCode(b);
	return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(s: string): Uint8Array | null {
	if (!/^[A-Za-z0-9_-]+$/.test(s)) return null;
	try {
		const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
		return Uint8Array.from(bin, (c) => c.charCodeAt(0));
	} catch {
		return null;
	}
}

async function key(secret: string): Promise<CryptoKey> {
	return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
		"sign",
		"verify",
	]);
}

// 128 random bits, as 32 lowercase hex characters.
export function newPlayerId(): string {
	const b = crypto.getRandomValues(new Uint8Array(16));
	return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

export const PLAYER_ID = /^[0-9a-f]{32}$/;

export async function signToken(secret: string, id: string): Promise<string> {
	const sig = await crypto.subtle.sign("HMAC", await key(secret), enc.encode(id));
	return b64url(new Uint8Array(sig));
}

// Constant-time check (crypto.subtle.verify).
export async function checkToken(secret: string, id: string, token: string): Promise<boolean> {
	const sig = fromB64url(token);
	if (!sig || sig.length !== 32) return false;
	return crypto.subtle.verify("HMAC", await key(secret), sig, enc.encode(id));
}

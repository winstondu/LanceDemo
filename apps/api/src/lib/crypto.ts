/**
 * Secrets, tokens and codes.
 *
 *  - High-entropy values (installation secrets, session tokens, connect secrets) and codes that
 *    must be looked up by value (request codes, staff codes) are stored as `keyedHash(value)`:
 *    HMAC-SHA-256 keyed with the server secret HASH_SECRET. Deterministic, so it can be indexed.
 *  - Low-entropy secrets a person types (admin passwords, PINs) are stored as salted PBKDF2
 *    hashes, with HASH_SECRET mixed into the salt: `hashSecret` / `verifySecret`.
 *
 * PBKDF2 cost and where it runs were measured on the deployed Worker; see docs/DEV.md
 * ("PBKDF2 measurements") and PBKDF2 below.
 */
import { env, exports } from "cloudflare:workers";

const encoder = new TextEncoder();

/**
 * PBKDF2-HMAC-SHA-256 settings.
 * `inDurableObject`: derive inside a PropertyDO instance instead of the Worker isolate. It must
 * stay true on the deployed Worker: one derivation is about 20 ms of CPU, the account's Worker
 * requests get about 10 ms, and sign-ins hashed in the Worker were answered with Cloudflare error
 * 1102 at random (docs/DEV.md, "PBKDF2 measurements"). Durable Objects have their own, much
 * larger CPU allowance.
 */
export const PBKDF2 = {
	iterations: 100_000,
	keyBits: 256,
	saltBytes: 16,
	inDurableObject: true,
	/** Hashing is spread over this many Durable Object instances when inDurableObject is true. */
	shards: 4,
} as const;

// ───────────── random ─────────────

export function randomBytes(length: number): Uint8Array {
	return crypto.getRandomValues(new Uint8Array(length));
}

/** URL-safe random token, 256 bits by default. */
export function randomToken(bytes = 32): string {
	return toBase64Url(randomBytes(bytes));
}

const ID_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";
/** `prefix_` + 16 random characters (80 bits), e.g. "job_7k2m9q4x8w3n5p1c". Lower case, URL safe. */
export function randomId(prefix: string): string {
	const bytes = randomBytes(16);
	let out = "";
	for (const b of bytes) out += ID_ALPHABET[b & 31];
	return `${prefix}_${out}`;
}

/** No I, L, O, U, 0, 1: easy to read aloud and to type. */
export const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
export const CODE_LENGTH = 8;

/** A random code of CODE_LENGTH characters, unformatted ("K7M29QXP"). ~39 bits. */
export function randomCode(length: number = CODE_LENGTH): string {
	let out = "";
	while (out.length < length) {
		// rejection sampling keeps the distribution uniform
		for (const b of randomBytes(length * 2)) {
			if (b < 240 && out.length < length) out += CODE_ALPHABET[b % CODE_ALPHABET.length];
		}
	}
	return out;
}

/** "K7M29QXP" → "K7M2-9QXP". This is the form shown to people and encoded in the QR code. */
export function formatCode(code: string): string {
	const c = normalizeCode(code);
	return c.length > 4 ? `${c.slice(0, 4)}-${c.slice(4)}` : c;
}

/** What people type → canonical form: upper case, only letters and digits. Hash and compare this. */
export function normalizeCode(input: string): string {
	return input.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

// ───────────── keyed hash (tokens, codes) ─────────────

let hmacKey: Promise<CryptoKey> | undefined;
function getHmacKey(): Promise<CryptoKey> {
	hmacKey ??= crypto.subtle.importKey("raw", encoder.encode(serverSecret()), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
	return hmacKey;
}

function serverSecret(): string {
	const secret = env.HASH_SECRET;
	if (!secret) throw new Error("HASH_SECRET is not set (see docs/DEV.md)");
	return secret;
}

/** HMAC-SHA-256(HASH_SECRET, value) as hex. Store and look up tokens and codes by this. */
export async function keyedHash(value: string): Promise<string> {
	const mac = await crypto.subtle.sign("HMAC", await getHmacKey(), encoder.encode(value));
	return toHex(new Uint8Array(mac));
}

/** keyedHash of a code as typed by a person (normalised first). */
export function codeHash(code: string): Promise<string> {
	return keyedHash(`code:${normalizeCode(code)}`);
}

// ───────────── PBKDF2 (passwords, PINs) ─────────────

/** Raw derivation. Exported for the cost measurement and the Durable Object; use hashSecret / verifySecret. */
export async function pbkdf2(plain: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
	const key = await crypto.subtle.importKey("raw", encoder.encode(plain), "PBKDF2", false, ["deriveBits"]);
	const pepper = encoder.encode(serverSecret());
	const fullSalt = new Uint8Array(salt.length + pepper.length);
	fullSalt.set(salt);
	fullSalt.set(pepper, salt.length);
	const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: fullSalt, iterations }, key, PBKDF2.keyBits);
	return new Uint8Array(bits);
}

async function derive(plain: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
	if (!PBKDF2.inDurableObject) return pbkdf2(plain, salt, iterations);
	const shard = randomBytes(1)[0]! % PBKDF2.shards;
	const hex = await exports.PropertyDO.getByName(`__hasher_${shard}`).pbkdf2Hex(plain, toHex(salt), iterations);
	return fromHex(hex);
}

/**
 * Hash an admin password or a PIN for storage: "pbkdf2$<iterations>$<salt b64url>$<hash b64url>".
 * Takes tens of milliseconds (a round trip to a Durable Object); a batch may run in parallel, it is
 * spread over PBKDF2.shards objects.
 */
export async function hashSecret(plain: string): Promise<string> {
	const salt = randomBytes(PBKDF2.saltBytes);
	const hash = await derive(plain, salt, PBKDF2.iterations);
	return `pbkdf2$${PBKDF2.iterations}$${toBase64Url(salt)}$${toBase64Url(hash)}`;
}

/** Constant-time check of a password or PIN against a stored hash. False for null / malformed hashes. */
export async function verifySecret(plain: string, stored: string | null | undefined): Promise<boolean> {
	if (!stored) return false;
	const [scheme, iterationsText, saltText, hashText] = stored.split("$");
	const iterations = Number(iterationsText);
	if (scheme !== "pbkdf2" || !Number.isInteger(iterations) || !saltText || !hashText) return false;
	const expected = fromBase64Url(hashText);
	const actual = await derive(plain, fromBase64Url(saltText), iterations);
	return timingSafeEqual(actual, expected);
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
	return diff === 0;
}

/** Constant-time string comparison (hex digests, the admin console password). */
export function safeEqualStrings(a: string, b: string): boolean {
	return timingSafeEqual(encoder.encode(a), encoder.encode(b));
}

// ───────────── encodings ─────────────

export function toHex(bytes: Uint8Array): string {
	let out = "";
	for (const b of bytes) out += b.toString(16).padStart(2, "0");
	return out;
}
export function fromHex(hex: string): Uint8Array {
	const out = new Uint8Array(hex.length / 2);
	for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	return out;
}
export function toBase64Url(bytes: Uint8Array): string {
	let binary = "";
	for (const b of bytes) binary += String.fromCharCode(b);
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function fromBase64Url(text: string): Uint8Array {
	const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
	const out = new Uint8Array(binary.length);
	for (let i = 0; i < out.length; i++) out[i] = binary.charCodeAt(i);
	return out;
}

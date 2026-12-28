/**
 * Seed and reset. OWNER: seed stream. The signatures are fixed by seed/types.ts (SeedApi);
 * callers import the functions from here.
 */
import { DEMO_ADMIN, type ResetResult } from "@lance/shared";
import { notImplemented } from "../lib/errors";
import type { DemoSignIns, SeedApi } from "./types";

export async function resetAll(): Promise<ResetResult> {
	return notImplemented("seed.resetAll");
}
export async function resetWorkData(): Promise<ResetResult> {
	return notImplemented("seed.resetWorkData");
}
export async function resetStaffAndPins(): Promise<ResetResult> {
	return notImplemented("seed.resetStaffAndPins");
}
export async function clearAccessData(): Promise<ResetResult> {
	return notImplemented("seed.clearAccessData");
}
export async function seedIfEmpty(): Promise<boolean> {
	return false;
}
export function demoSignIns(): DemoSignIns {
	return { admin: { ...DEMO_ADMIN }, hotels: [] };
}

export const seed: SeedApi = { resetAll, resetWorkData, resetStaffAndPins, clearAccessData, seedIfEmpty, demoSignIns };

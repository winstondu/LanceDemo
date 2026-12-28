/**
 * Floor plan import: the SVG sources named in manifest.json → seed geometry.
 *
 *   npx tsx floorplans/import.ts            write apps/api/src/seed/generated/floorplans.json
 *   npx tsx floorplans/import.ts --check    exit 1 if that file is not what the sources produce
 *
 * Fatal problems (a missing, duplicate or unclosed room, a shape outside the building, …) are
 * listed for every file and the script exits 1 without writing. Overlaps are printed as warnings
 * and stored in the output. The rules are in lib/svg-import.ts.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { FloorPlanImportSchema, type FloorPlanImport } from "@lance/shared";
import { FloorPlanImportError } from "./lib/svg-import";
import { buildImport, type Manifest } from "./lib/build";

const here = import.meta.dirname;
const manifest = JSON.parse(readFileSync(path.join(here, "manifest.json"), "utf8")) as Manifest & { output: string };
const target = path.resolve(here, manifest.output);

let result: FloorPlanImport;
try {
	result = buildImport(manifest, (file) => readFileSync(path.join(here, file), "utf8"));
} catch (error) {
	if (error instanceof FloorPlanImportError) {
		console.error(error.message);
		process.exit(1);
	}
	throw error;
}
const parsed = FloorPlanImportSchema.parse(result);
const text = JSON.stringify(parsed) + "\n";

for (const warning of parsed.warnings) console.warn(`warning: ${warning}`);
for (const property of parsed.properties) {
	for (const floor of property.floors) {
		const rooms = floor.spaces.filter((s) => s.kind === "guestroom").length;
		console.log(`${property.key} floor ${floor.number} (${floor.source}): ${rooms} rooms, ${floor.spaces.length - rooms} other spaces, ${floor.decor.length} decor paths`);
	}
}

if (process.argv.includes("--check")) {
	let current = "";
	try {
		current = readFileSync(target, "utf8");
	} catch {
		// missing counts as out of date
	}
	if (current !== text) {
		console.error(`${path.relative(process.cwd(), target)} is out of date. Run: npx tsx floorplans/import.ts`);
		process.exit(1);
	}
	console.log("Up to date.");
} else {
	mkdirSync(path.dirname(target), { recursive: true });
	writeFileSync(target, text);
	console.log(`Wrote ${path.relative(process.cwd(), target)} (${(text.length / 1024).toFixed(1)} KB)`);
}

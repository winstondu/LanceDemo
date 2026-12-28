/** Manifest + SVG texts → the import file. Pure: the caller supplies the file reader. */
import type { FloorPlanImport, ImportedProperty } from "@lance/shared";
import { FloorPlanImportError, importFloorSvg } from "./svg-import";

export interface Manifest {
	properties: Array<{
		/** Stable key the seed uses to find the hotel's plans. */
		key: string;
		floors: Array<{ number: number; name: string; file: string; /** Room numbers the drawing must contain, exactly. */ rooms: string[] }>;
	}>;
}

/** Imports every floor. Problems of all files are collected into one FloorPlanImportError. */
export function buildImport(manifest: Manifest, read: (file: string) => string): FloorPlanImport {
	const problems: string[] = [];
	const warnings: string[] = [];
	const properties: ImportedProperty[] = [];
	for (const property of manifest.properties) {
		const floors: ImportedProperty["floors"] = [];
		const seenRooms = new Map<string, string>();
		for (const entry of property.floors) {
			try {
				const { floor, warnings: found } = importFloorSvg(read(entry.file), { source: entry.file, expectedRooms: entry.rooms, number: entry.number, name: entry.name });
				floors.push(floor);
				warnings.push(...found);
				for (const space of floor.spaces) {
					if (!space.roomNumber) continue;
					const other = seenRooms.get(space.roomNumber);
					if (other) problems.push(`${entry.file}: room ${space.roomNumber} is also drawn in ${other}`);
					seenRooms.set(space.roomNumber, entry.file);
				}
			} catch (error) {
				if (error instanceof FloorPlanImportError) problems.push(...error.problems.map((p) => `${entry.file}: ${p}`));
				else problems.push(`${entry.file}: ${error instanceof Error ? error.message : String(error)}`);
			}
		}
		floors.sort((a, b) => a.number - b.number);
		properties.push({ key: property.key, floors });
	}
	if (problems.length > 0) throw new FloorPlanImportError("floor plans", problems);
	return { formatVersion: 1, properties, warnings };
}

import { z } from "zod";
import { DecorPathSchema, PolygonSchema } from "./entities";
import { PlanSpaceKindSchema } from "./enums";

/**
 * Output of the floor plan import script (floorplans/ → apps/api/src/seed/generated/floorplans.json).
 * The seed turns it into rows of floors, floor_plans, plan_spaces (and links guestrooms to rooms
 * by room number). Geometry only: nothing here knows about status or work.
 */
export const ImportedSpaceSchema = z.object({
  kind: PlanSpaceKindSchema,
  /** Room number for guestrooms ("207", from the SVG id "room-207"); a short name otherwise. */
  label: z.string().min(1),
  /** Set exactly for kind "guestroom". */
  roomNumber: z.string().nullable(),
  polygon: PolygonSchema,
  labelX: z.number(),
  labelY: z.number(),
});
export type ImportedSpace = z.infer<typeof ImportedSpaceSchema>;

export const ImportedFloorSchema = z.object({
  number: z.number().int(),
  name: z.string(),
  /** Source file, for error messages. */
  source: z.string(),
  width: z.number().positive(),
  height: z.number().positive(),
  decor: z.array(DecorPathSchema),
  spaces: z.array(ImportedSpaceSchema),
});
export type ImportedFloor = z.infer<typeof ImportedFloorSchema>;

export const ImportedPropertySchema = z.object({
  /** Stable key chosen by the seed, e.g. "demo-hotel" or "harbor-inn". */
  key: z.string().min(1),
  floors: z.array(ImportedFloorSchema).min(1),
});
export type ImportedProperty = z.infer<typeof ImportedPropertySchema>;

export const FloorPlanImportSchema = z.object({
  /** Bumped when the shape of this file changes. */
  formatVersion: z.literal(1),
  properties: z.array(ImportedPropertySchema).min(1),
  /** Non-fatal findings (e.g. suspicious overlaps). Fatal problems make the script exit non-zero instead. */
  warnings: z.array(z.string()),
});
export type FloorPlanImport = z.infer<typeof FloorPlanImportSchema>;

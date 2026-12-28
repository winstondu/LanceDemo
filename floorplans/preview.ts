/**
 * Renders each imported floor the way the phone shows it (status colours, room number, status
 * code and an assignee mark, at phone width) so a drawing can be judged before it ships.
 *
 *   npx tsx floorplans/preview.ts <output-directory> [width-in-pixels]
 *
 * Also prints every room whose marks would not fit inside its shape.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { PERSON_COLORS, STATUS_COLORS, pointInPolygon, polygonBounds, polygonToPath, type FloorPlanImport, type ImportedSpace, type Point } from "@lance/shared";

const out = path.resolve(process.argv[2] ?? "floorplan-preview");
const viewWidth = Number(process.argv[3] ?? 390);
mkdirSync(out, { recursive: true });
const data = JSON.parse(readFileSync(path.join(import.meta.dirname, "../apps/api/src/seed/generated/floorplans.json"), "utf8")) as FloorPlanImport;

const CODES = ["OD", "OC", "VD", "VC", "VR", "OOO"] as const;
const PEOPLE = Object.values(PERSON_COLORS);
const WALL = "#2B2B2B";

/** The same sizing rule as the app's map (apps/mobile/src/features/map/PlanDrawing.tsx). */
function fontOf(space: ImportedSpace): number {
	const b = polygonBounds(space.polygon);
	const halfW = Math.min(space.labelX - b.minX, b.maxX - space.labelX);
	const halfH = Math.min(space.labelY - b.minY, b.maxY - space.labelY);
	return Math.max(1, Math.min((2 * halfW) / 3.5, (2 * halfH) / 3.1));
}

const pages: Array<{ name: string; html: string; height: number }> = [];
for (const property of data.properties) {
	for (const floor of property.floors) {
		const rooms = floor.spaces.filter((s) => s.roomNumber !== null);
		const fonts = rooms.map(fontOf).sort((a, b) => a - b);
		const median = fonts[Math.floor(fonts.length / 2)]!;
		const pen = median * 0.07;
		let svg = "";
		for (const s of floor.spaces.filter((x) => x.roomNumber === null)) {
			svg += `<path d="${polygonToPath(s.polygon)}" fill="${s.kind === "corridor" || s.kind === "lobby" ? "#FAFAF8" : "#E9E9E4"}" stroke="${WALL}" stroke-width="${pen * 1.2}"/>`;
			const b = polygonBounds(s.polygon);
			const size = median * 0.52;
			if (b.maxX - b.minX >= s.label.length * size * 0.72 && b.maxY - b.minY >= size * 1.6) svg += `<text x="${s.labelX}" y="${s.labelY + size * 0.35}" font-size="${size}" font-weight="600" fill="#9A9A94" text-anchor="middle">${s.label.toUpperCase()}</text>`;
		}
		rooms.forEach((s, i) => {
			const c = STATUS_COLORS[CODES[i % CODES.length]!];
			svg += `<path d="${polygonToPath(s.polygon)}" fill="${c.bg}" stroke="${WALL}" stroke-width="${pen * 1.2}"/>`;
		});
		for (const d of floor.decor) {
			if (d.kind === "label") svg += `<text x="${d.x}" y="${d.y}" font-size="${median * 0.5}" fill="#9A9A94" text-anchor="middle">${d.text}</text>`;
			else {
				const stroke = d.kind === "outline" || d.kind === "wall" ? WALL : d.kind === "window" ? "#7FA7C9" : d.kind === "door" ? "#6B6B66" : d.kind === "stairs" ? "#9A9A94" : "#8F8F88";
				const factor = d.kind === "outline" ? 3.4 : d.kind === "wall" ? 2.2 : d.kind === "window" ? 2 : 0.9;
				svg += `<path d="${d.d}" fill="none" stroke="${stroke}" stroke-width="${d.strokeWidth ?? pen * factor}" stroke-linecap="round" stroke-linejoin="round"/>`;
			}
		}
		rooms.forEach((s, i) => {
			const f = Math.min(fontOf(s), median * 1.1);
			const code = CODES[i % CODES.length]!;
			const c = STATUS_COLORS[code];
			const codeSize = f * 0.62;
			const codeWidth = code.length * codeSize * 0.7;
			const r = f * 0.55;
			const rowWidth = codeWidth + f * 0.3 + 2 * r;
			const rowLeft = s.labelX - rowWidth / 2;
			const rowY = s.labelY + f * 0.78;
			const ax = rowLeft + codeWidth + f * 0.3 + r;
			svg += `<text x="${s.labelX}" y="${s.labelY - f * 0.12}" font-size="${f}" font-weight="700" fill="${c.fg}" text-anchor="middle">${s.roomNumber}</text>`;
			svg += `<text x="${rowLeft + codeWidth / 2}" y="${rowY + codeSize * 0.36}" font-size="${codeSize}" font-weight="700" fill="${c.fg}" text-anchor="middle">${code}</text>`;
			svg += `<circle cx="${ax}" cy="${rowY}" r="${r}" fill="${PEOPLE[i % PEOPLE.length]!.bg}" stroke="#fff" stroke-width="${f * 0.06}"/>`;
			// do the marks stay inside the room?
			const w = f * 3.4;
			const h = f * 2.9;
			const corners: Point[] = [[s.labelX - w / 2, s.labelY - h / 2], [s.labelX + w / 2, s.labelY - h / 2], [s.labelX + w / 2, s.labelY + h / 2], [s.labelX - w / 2, s.labelY + h / 2]];
			const outside = corners.filter((p) => !pointInPolygon(p, s.polygon));
			if (outside.length) console.warn(`${property.key} floor ${floor.number}: the marks of room ${s.roomNumber} poke out of its shape near ${outside.map((p) => p.map(Math.round).join(",")).join(" ")} (font ${f.toFixed(1)})`);
		});
		const height = Math.round((viewWidth * floor.height) / floor.width);
		pages.push({
			name: `${property.key}-floor-${floor.number}-phone`,
			height,
			html: `<body style="margin:0;background:#F6F6F4"><svg xmlns="http://www.w3.org/2000/svg" width="${viewWidth}" height="${height}" viewBox="0 0 ${floor.width} ${floor.height}" font-family="Roboto, Helvetica, Arial, sans-serif">${svg}</svg></body>`,
		});
	}
}

async function main(): Promise<void> {
	// Playwright is preinstalled globally; only the few calls used here are typed.
	interface Page {
		setViewportSize(size: { width: number; height: number }): Promise<void>;
		setContent(html: string): Promise<void>;
		screenshot(options: { path: string }): Promise<unknown>;
	}
	interface Browser {
		newPage(options: { deviceScaleFactor: number }): Promise<Page>;
		close(): Promise<void>;
	}
	const { chromium } = createRequire(import.meta.url)("playwright") as { chromium: { launch(): Promise<Browser> } };
	const browser = await chromium.launch();
	const page = await browser.newPage({ deviceScaleFactor: 2 });
	for (const p of pages) {
		await page.setViewportSize({ width: viewWidth, height: p.height });
		await page.setContent(p.html);
		await page.screenshot({ path: path.join(out, `${p.name}.png`) });
		console.log(path.join(out, `${p.name}.png`));
	}
	await browser.close();
}
void main();

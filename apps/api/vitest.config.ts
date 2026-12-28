import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

/**
 * Tests run inside the Workers runtime with a throw-away D1 database and Durable Objects.
 * test/setup.ts applies the migrations before each file; storage is isolated per test file.
 */
export default defineConfig(async () => {
	const migrations = await readD1Migrations(path.join(import.meta.dirname, "migrations"));
	return {
		plugins: [
			cloudflareTest({
				config: true,
				miniflare: {
					bindings: {
						TEST_MIGRATIONS: migrations,
						HASH_SECRET: "test-hash-secret",
						ADMIN_CONSOLE_PASSWORD: "winstonlance",
						// Tests load exactly the data they need (call resetAll() from ../src/seed for the full mock hotel).
						AUTO_SEED: "0",
					},
				},
			}),
		],
		test: {
			include: ["test/**/*.test.ts"],
			setupFiles: ["test/setup.ts"],
		},
	};
});

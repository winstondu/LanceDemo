import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

/**
 * Tests run inside the Workers runtime with throw-away Durable Objects, one of which is the
 * database (it applies the migrations when it first starts). Storage is isolated per test file.
 */
export default defineConfig(async () => {
	return {
		plugins: [
			cloudflareTest({
				config: true,
				miniflare: {
					bindings: {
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
		},
	};
});

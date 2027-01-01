/// <reference types="vitest" />
/// <reference types="vite/client" />

import { defineConfig, type Plugin } from "vite";
import preact from "@preact/preset-vite";
import { compression } from "vite-plugin-compression2";
import { analyzer } from 'vite-bundle-analyzer'

// Release builds get the version semantic-release is about to tag (see release.config.js);
// every other build is marked "dev" so it is never mistaken for a release.
const WIDGET_VERSION = process.env.WIDGET_VERSION || "dev";

// Puts the version on the bundle's first line, so any copy of it (e.g. Cognigy.AI's static
// files) shows which release it is. Rollup's `banner` would land after Vite's helper prelude
// and be stripped by terser, so it is added once the chunk is final, before compression.
// The banner adds one generated line, so a source map (dev builds) gets one empty line
// of mappings (a leading ";") to stay aligned.
const versionBanner = (): Plugin => ({
	name: "version-banner",
	generateBundle(_options, bundle) {
		for (const chunk of Object.values(bundle)) {
			if (chunk.type !== "chunk" || !chunk.isEntry) continue;
			chunk.code = `/*! @cognigy/click-to-call-widget ${WIDGET_VERSION} */\n${chunk.code}`;
			if (chunk.map) chunk.map.mappings = `;${chunk.map.mappings}`;
			const mapAsset = bundle[`${chunk.fileName}.map`];
			if (mapAsset?.type === "asset") {
				const map = JSON.parse(String(mapAsset.source));
				map.mappings = `;${map.mappings}`;
				mapAsset.source = JSON.stringify(map);
			}
		}
	},
});

export default defineConfig(({ mode }) => {
	const isProd = mode === "production";
	// const isPreview = command === 'serve'

	return {
		plugins: [
			preact(),
			versionBanner(),
			// Only add compression in production
			...(isProd
				? [
					compression({
						algorithms: ["gzip", "brotliCompress"],
						threshold: 1024,
					}),
				]
				: []),
			// Keeps `vite build` alive, so opt-in: `npm run build:analyze`.
			...(process.env.ANALYZE ? [analyzer()] : []),
		],
		define: {
			"process.env": {
				NODE_ENV: JSON.stringify(process.env.NODE_ENV)
			},
			__WIDGET_VERSION__: JSON.stringify(WIDGET_VERSION),
		},
		build: {
			lib: {
				entry: "src/main.tsx",
				name: "WebRTCWidget",
				// Unwrapped ("cjs") leaked ~490 names onto window, incl. Preact's `_` (CGY-36067).
				formats: ["iife"],
				fileName: () => "webRTCWidget.js",
			},
			// Add output directory configuration
			outDir: "dist",
			minify: isProd ? "terser" : false,
			terserOptions: isProd
				? {
					compress: {
						drop_console: true,
						drop_debugger: true,
					},
				}
				: undefined,
			rollupOptions: {
				output: {
					manualChunks: undefined,
					compact: isProd,
					// Force a single file output
					inlineDynamicImports: true,
					// Ensure assets are included in the main bundle
					assetFileNames: "assets/[name][extname]",
					// Specify the exact output format for the main file
					entryFileNames: "webRTCWidget.js",
					// Disable code splitting
					preserveModules: false,
				},
			},
			reportCompressedSize: isProd,
			sourcemap: !isProd,
		},
		server: {
			port: 3000,
			host: true,
			fs: {
				allow: [".."],
			},
			origin: "http://localhost:3000",
			hmr: {
				overlay: true,
			},
			watch: {
				usePolling: true,
			},
		},
		preview: {
			port: 3000,
		},
		test: {
			globals: true,
			environment: "jsdom",
			setupFiles: "./src/spec/setup.ts",
			coverage: { include: ["src/**/*.{ts,tsx}"], exclude: ["src/spec/**", "src/mocks/**"], reporter: ["text", "lcov"] },
			// Inline the SDK so vi.mock("jssip") also intercepts its own jssip import.
			server: { deps: { inline: ["@cognigy/click-to-call-sdk"] } },
			alias: {
				"react": "preact/compat",
				"react-dom": "preact/compat",
			},
		},
		root: ".",
	};
});

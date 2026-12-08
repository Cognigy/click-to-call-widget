/// <reference types="vite/client" />
interface ImportMetaEnv {
	readonly NODE_ENV: string;
}

/** Set at build time from WIDGET_VERSION, "dev" outside release builds. */
declare const __WIDGET_VERSION__: string;

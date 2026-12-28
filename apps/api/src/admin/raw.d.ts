/** Vite's `?raw` imports: the file's text as a string (the console's page, styles and script). */
declare module "*?raw" {
	const text: string;
	export default text;
}

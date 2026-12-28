/**
 * Reloading a tab gives a brand-new phone, but the browser reopens the page it was on. The
 * signed-out screens would then ask for a code, or show a hotel this phone isn't bound to, out of
 * nowhere. So they only open once the first screen has been shown in this page load.
 */
let started = false;
export function markStarted(): void {
  started = true;
}
export function hasStarted(): boolean {
  return started;
}

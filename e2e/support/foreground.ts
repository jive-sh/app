import type { Page } from "playwright";

/** A browser can emit both events for one return to a tab. */
export async function setForeground(page: Page, foreground: boolean) {
  await page.evaluate((foreground) => {
    Object.defineProperty(document, "hasFocus", { configurable: true, value: () => foreground });
    Object.defineProperty(document, "visibilityState", { configurable: true, value: foreground ? "visible" : "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event(foreground ? "focus" : "blur"));
  }, foreground);
}

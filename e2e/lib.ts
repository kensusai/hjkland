/**
 * Shared helpers for the Playwright specs.
 */
import type { Page } from "@playwright/test";

/** Press keys one by one with a small delay so vim keeps up. */
export async function pressKeys(
  page: Page,
  keys: string[],
  delayMs = 45,
): Promise<void> {
  for (const key of keys) {
    await page.keyboard.press(key);
    await page.waitForTimeout(delayMs);
  }
}

/** Wipe the app's IndexedDB so runs start from a fresh profile. */
export async function resetDatabase(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const request = indexedDB.deleteDatabase("hjkland");
        request.onsuccess =
          request.onerror =
          request.onblocked =
            () => resolve();
      }),
  );
  await page.reload();
}

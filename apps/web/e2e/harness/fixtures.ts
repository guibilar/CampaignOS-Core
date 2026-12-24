import {
  expect,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";

import type { Account } from "./api";
import { PASSWORD, WEB_URL } from "./stack";

export const SHOTS_DIR = process.env.E2E_SHOTS_DIR ?? "e2e/.results/shots";

export type Seat = {
  account: Account;
  context: BrowserContext;
  page: Page;
  /** Console errors and page errors collected while the seat was open. */
  errors: string[];
};

/**
 * One person at the table: a fresh browser context, signed in through the
 * real login form, sitting on the campaign desktop.
 */
export async function sit(
  browser: Browser,
  account: Account,
  campaignId: string,
  options: { mobile?: boolean } = {},
): Promise<Seat> {
  const context = await browser.newContext(
    options.mobile
      ? {
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: true,
          deviceScaleFactor: 2,
        }
      : { viewport: { width: 1440, height: 900 } },
  );
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  await page.goto(`${WEB_URL}/login`);
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await page.waitForURL(/dashboard/);
  await page.goto(`${WEB_URL}/campaigns/${campaignId}`);
  await waitForLive(page);
  return { account, context, page, errors };
}

/**
 * Waits until the desktop has rendered and its subscription socket is open,
 * so a test that publishes right after this cannot race the subscribe.
 */
export async function waitForLive(page: Page) {
  await expect(
    page
      .getByRole("button", { name: "CampaignOS" })
      .or(
        // The mobile shell's Back/Home/Recents bar.
        page.getByRole("group", { name: "Navigation" }),
      )
      .first(),
  ).toBeVisible({ timeout: 30_000 });
  // Every subscription travels one graphql-ws socket; give it a beat to ack.
  await page.waitForTimeout(800);
}

/** Opens (or raises) a catalog window from its desktop icon. */
export async function openWindow(page: Page, title: string): Promise<Locator> {
  const win = windowNamed(page, title);
  // Through the start menu rather than the desktop icon: open windows cover
  // the icons, and the start menu both opens a closed window and raises an
  // open one that something else is covering.
  await page.getByRole("button", { name: "CampaignOS", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Start menu" })
    // Not exact: an unread badge is part of the name ("Chat 1 unread message").
    .getByRole("button", {
      name: new RegExp(`^${title}(\\s*\\d+\\+? unread .*)?$`),
    })
    .click();
  await expect(win).toBeVisible();
  return win;
}

export function windowNamed(page: Page, title: string | RegExp): Locator {
  return page.getByRole("dialog", {
    name: title,
    exact: typeof title === "string",
  });
}

/** Runs `act`, then measures how long until `landed` holds. */
export async function latency(
  act: () => Promise<unknown>,
  landed: () => Promise<unknown>,
): Promise<number> {
  const started = Date.now();
  await act();
  await landed();
  return Date.now() - started;
}

export const timings: Record<string, number> = {};
export function record(name: string, ms: number) {
  timings[name] = ms;
  console.log(`  ⏱  ${name}: ${ms}ms`);
}

export async function shot(page: Page, name: string) {
  await page.screenshot({ path: `${SHOTS_DIR}/${name}.png` });
}

/** Errors worth failing on: everything except known-benign noise. */
export function realErrors(seat: Seat): string[] {
  return seat.errors.filter(
    (e) =>
      // Leaflet tile requests to the public OSM servers fail in a sandbox.
      !/tile\.openstreetmap|ERR_TUNNEL|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_REFUSED|WebSocket connection|Failed to load resource/.test(
        e,
      ),
  );
}

/** Opens an app from the mobile home screen (Home first, from anywhere). */
export async function openMobileApp(
  page: Page,
  title: string,
): Promise<Locator> {
  await page
    .getByRole("group", { name: "Navigation" })
    .getByRole("button", { name: "Home" })
    .click();
  await page
    .getByRole("button", {
      name: new RegExp(`^${title}(\\s*\\d+\\+? unread .*)?$`),
    })
    .first()
    .click();
  return mobileApp(page, title);
}

/**
 * The foreground mobile app with this title. Background apps are `hidden`, so
 * their headings are out of the accessibility tree and never match.
 */
export function mobileApp(page: Page, title: string | RegExp): Locator {
  const exact =
    typeof title === "string"
      ? new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`)
      : title;
  // The app's slot: the element whose own app bar carries this title.
  return page
    .locator("div:not([hidden])")
    .filter({ has: page.locator(":scope > div > h2", { hasText: exact }) })
    .first();
}

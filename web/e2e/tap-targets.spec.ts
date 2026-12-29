import type { Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { cleanupDevUsers, closeDb, createDevUser, phoneFor } from "./support/dev-users";

/**
 * Phones need tap targets at least 44px tall. Measures every visible
 * button, link and text field on each screen (and in open sheets/dialogs).
 */
const MIN = 44;

async function smallTargets(page: Page) {
  return page.evaluate((min) => {
    const els = document.querySelectorAll<HTMLElement>(
      'a[href], button, input:not([type="hidden"]), textarea, select, [role="button"]',
    );
    const out: string[] = [];
    for (const el of els) {
      if (el.closest("[hidden], [aria-hidden='true'], nextjs-portal")) continue;
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (r.width === 0 || r.height === 0 || style.visibility === "hidden" || style.display === "none") continue;
      if (r.height < min - 0.5) {
        const label = (el.getAttribute("aria-label") || el.innerText || el.id || el.getAttribute("name") || el.getAttribute("placeholder") || el.tagName).trim().replace(/\s+/g, " ");
        out.push(`${el.tagName.toLowerCase()} "${label.slice(0, 30)}" is ${Math.round(r.height)}px tall`);
      }
    }
    return out;
  }, MIN);
}

test.beforeAll(cleanupDevUsers);
test.afterAll(async () => {
  await cleanupDevUsers();
  await closeDb();
});

test("every tap target is at least 44px tall", async ({ browser }, testInfo) => {
  const problems: Record<string, string[]> = {};
  const check = async (page: Page, screen: string) => {
    const small = await smallTargets(page);
    if (small.length) problems[screen] = small;
  };

  // Signed out.
  const anon = await phoneFor(browser, testInfo);
  const login = await anon.newPage();
  await login.goto("/login");
  await login.getByRole("button", { name: "Continue with Google" }).waitFor();
  await check(login, "login");

  // Signed in: new group (with chips), group screen, switcher, settings, leave confirm.
  const asha = await createDevUser("tap-asha", "Asha");
  const a = await phoneFor(browser, testInfo, asha);
  const page = await a.newPage();
  await page.goto("/new");
  // Server-rendered: typing before the page's scripts attach loses the chips
  // (the group then has only Asha, and nothing to owe). Retry until they show.
  const others = page.getByLabel("Who else?");
  await expect(async () => {
    await others.fill("");
    await others.pressSequentially("Rahul Neha ");
    await expect(page.getByRole("button", { name: "Remove Neha" })).toBeVisible({ timeout: 1000 });
  }).toPass();
  await check(page, "new group");
  await page.getByLabel("Group name").fill("Tap test");
  await page.getByRole("button", { name: "Create group" }).click();
  await page.getByRole("heading", { name: "No expenses yet" }).waitFor();
  await check(page, "group");
  await page.getByRole("button", { name: "Add expense" }).click();
  await page.keyboard.type("900");
  await page.getByRole("button", { name: /Paid by/ }).click();
  await check(page, "add sheet + payer list + equal split");
  await page.getByRole("radio", { name: "Unequally" }).click();
  await check(page, "add sheet + unequal split");
  await page.getByLabel("What was it for?").fill("Tap test dinner");
  await page.getByRole("radio", { name: "Equally", exact: true }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByTestId("expense-row").first().waitFor();
  await page.waitForTimeout(500);
  await check(page, "group with an expense");
  await page.getByRole("button", { name: /members: show everyone/ }).click();
  await page.getByTestId("members-list").waitFor();
  await check(page, "members sheet");
  await page.keyboard.press("Escape");
  await page.getByTestId("members-list").waitFor({ state: "hidden" });
  await page.getByRole("tab", { name: "Balances" }).click();
  await page.getByRole("switch", { name: /Simplify/ }).click();
  await check(page, "balances, simplified");
  await page.getByRole("button", { name: /^Settle up:/ }).first().click();
  await page.getByRole("dialog").waitFor();
  await page.waitForTimeout(500);
  await check(page, "settle up sheet");
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await page.getByRole("tab", { name: "Expenses" }).click();
  await page.getByTestId("expense-row").first().getByRole("button").click();
  await page.getByRole("dialog").waitFor();
  await check(page, "edit sheet");
  await page.getByRole("button", { name: "Delete expense" }).click();
  await page.getByRole("button", { name: "Undo" }).waitFor();
  await check(page, "undo toast");
  await page.getByRole("button", { name: /Switch group/ }).click();
  await page.getByRole("dialog").waitFor();
  await check(page, "group switcher");
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Group settings" }).click();
  await page.getByRole("heading", { name: "Settings" }).waitFor();
  await page.getByLabel("Add people").pressSequentially("Kiran ");
  await expect(page.getByLabel(/Your UPI ID/)).toBeVisible(); // so its size is checked too
  await check(page, "settings");
  await page.getByRole("button", { name: "Leave group" }).click();
  await check(page, "leave confirm");
  const invite = await page.getByTestId("invite-url").innerText();

  // Join screen, as someone else.
  const b = await phoneFor(browser, testInfo, await createDevUser("tap-bilal", "Bilal"));
  const join = await b.newPage();
  await join.goto(invite);
  await join.getByText("You're invited to").waitFor();
  await check(join, "join");

  await Promise.all([anon.close(), a.close(), b.close()]);
  expect(problems).toEqual({});
});

test("paying with UPI and correcting a payment: every tap target is at least 44px tall", async ({ browser }, testInfo) => {
  // Rahul owes Asha, who has a UPI ID.
  const [asha, rahul] = [await createDevUser("tapu-asha", "Asha"), await createDevUser("tapu-rahul", "Rahul")];
  await asha.api.rpc("set_upi_id", { new_upi_id: "asha@okaxis" });
  const { data: groupId } = await asha.api.rpc("create_group", { group_name: "Tap test", my_name: "Asha", other_names: ["Rahul"] });
  const { data: members } = await asha.api.from("members").select("id, display_name").eq("group_id", groupId);
  const id = (name: string) => members!.find((m) => m.display_name === name)!.id;
  const { data: group } = await asha.api.from("groups").select("invite_code").eq("id", groupId).single();
  await rahul.api.rpc("join_group", { code: group!.invite_code, claim_member_id: id("Rahul") });
  const { error } = await asha.api.rpc("create_expense", {
    group_id: groupId, description: "Dinner", payer_member_id: id("Asha"), total_paise: 70000, split_type: "unequal", shares: { [id("Rahul")]: 70000 },
  });
  expect(error).toBeNull();

  const context = await phoneFor(browser, testInfo, rahul);
  const page = await context.newPage();
  const hydrated = page.waitForRequest((r) => r.url().includes("/rest/v1/rpc/record_group_open"));
  await page.goto(`/g/${groupId}`);
  await hydrated;
  await page.getByRole("tab", { name: "Balances" }).click();
  await page.getByRole("button", { name: "Pay Asha" }).click();
  await page.getByRole("button", { name: "Copy UPI ID" }).waitFor();
  await page.waitForTimeout(500);
  expect(await smallTargets(page)).toEqual([]);

  // Don't really follow the link: a desktop browser would ask to open an app, and block taps until answered.
  await page.evaluate(() => window.addEventListener("click", (e) => (e.target as Element).closest('a[href^="upi:"]') && e.preventDefault()));
  await page.getByRole("link", { name: /with UPI$/ }).click();
  await page.getByRole("button", { name: "Yes, record it" }).waitFor();
  expect(await smallTargets(page)).toEqual([]);
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByTestId("ask-paid").waitFor();
  expect(await smallTargets(page)).toEqual([]);

  // The payment in the list, and correcting it.
  await page.getByTestId("ask-paid").click();
  await page.getByRole("button", { name: "Yes, record it" }).click();
  await page.getByRole("tab", { name: "Expenses" }).click();
  await page.getByTestId("payment-row").getByRole("button").click();
  await page.getByRole("button", { name: "Delete payment" }).waitFor();
  await page.waitForTimeout(500);
  expect(await smallTargets(page)).toEqual([]);
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  expect(await smallTargets(page)).toEqual([]);
  await context.close();
});

import type { Browser, Page, TestInfo } from "@playwright/test";
import { expect, test } from "./support/test";
import { cleanupDevUsers, closeDb, createDevUser, phoneFor, type DevUser } from "./support/dev-users";

test.beforeAll(cleanupDevUsers);
test.afterAll(async () => {
  await cleanupDevUsers();
  await closeDb();
});

/**
 * Asha paid ₹2,100 for Asha, Rahul and Neha equally, so Rahul and Neha owe
 * her ₹700 each. Neha paid ₹300 for Bilal, who owes her that. Rahul has
 * joined; Neha and Bilal are placeholders.
 */
async function setUp(tag: string) {
  const asha = await createDevUser(`${tag}-asha`, "Asha");
  const rahul = await createDevUser(`${tag}-rahul`, "Rahul");
  const { data: groupId } = await asha.api.rpc("create_group", { group_name: "Goa trip", my_name: "Asha", other_names: ["Rahul", "Neha", "Bilal"] });
  const ids: Record<string, string> = Object.fromEntries(
    ((await asha.api.from("members").select("id, display_name").eq("group_id", groupId)).data ?? []).map((m) => [m.display_name, m.id]),
  );
  const { data: code } = await asha.api.from("groups").select("invite_code").eq("id", groupId).single();
  expect((await rahul.api.rpc("join_group", { code: code!.invite_code, claim_member_id: ids.Rahul })).error).toBeNull();
  const add = async (description: string, payer: string, total: number, shares: Record<string, number>) => {
    const { error } = await asha.api.rpc("create_expense", {
      group_id: groupId, description, payer_member_id: ids[payer], total_paise: total, split_type: "unequal",
      shares: Object.fromEntries(Object.entries(shares).map(([name, paise]) => [ids[name], paise])),
    });
    expect(error).toBeNull();
  };
  await add("Villa", "Asha", 210000, { Asha: 70000, Rahul: 70000, Neha: 70000 });
  await add("Cab", "Neha", 30000, { Bilal: 30000 });
  return { asha, rahul, groupId: groupId as string, ids };
}

async function openBalances(browser: Browser, testInfo: TestInfo, user: DevUser, groupId: string) {
  const context = await phoneFor(browser, testInfo, user);
  const page = await context.newPage();
  const hydrated = page.waitForRequest((r) => r.url().includes("/rest/v1/rpc/record_group_open"));
  await page.goto(`/g/${groupId}`);
  await hydrated;
  await page.getByRole("tab", { name: "Balances" }).click();
  await expect(page.getByTestId("debt-row").first()).toBeVisible();
  return { context, page };
}

/** The live payments as the server stored them, oldest first: [from, to, paise]. */
async function stored(user: DevUser, groupId: string, ids: Record<string, string>) {
  const { data, error } = await user.api.from("payments").select("*").eq("group_id", groupId).is("deleted_at", null).order("created_at");
  if (error) throw error;
  const name = (id: string) => Object.keys(ids).find((n) => ids[n] === id);
  return data.map((p) => [name(p.from_member_id), name(p.to_member_id), p.amount_paise]);
}

const row = (page: Page, from: string, to: string) => page.locator(`[data-testid="debt-row"][data-from="${from}"][data-to="${to}"]`);
const settleButton = (page: Page, text: string) => page.getByRole("button", { name: `Settle up: ${text}` });
const amount = (page: Page) => page.getByLabel("Amount in rupees");
const save = (page: Page) => page.getByRole("button", { name: "Save", exact: true });
const CREATE = "**/rest/v1/rpc/create_payment";

test("settle in full: tap a row, Save, and the debt is gone", async ({ browser }, testInfo) => {
  const { asha, rahul, groupId, ids } = await setUp("full");
  const { context, page } = await openBalances(browser, testInfo, asha, groupId);
  await expect(page.getByTestId("my-summary")).toHaveText(/You get back\s*₹1,400/);

  await settleButton(page, "Rahul owes you ₹700").click(); // tap 1
  await expect(page.getByTestId("settle-who")).toHaveText("Rahul paid you");
  await expect(amount(page)).toHaveValue("700");
  await expect(amount(page)).not.toBeFocused(); // already filled in, so no keyboard in the way
  await expect(page.getByTestId("settle-hint")).toHaveText("This settles it in full.");
  await expect(page.getByRole("dialog")).toContainText("Today");
  await save(page).click(); // tap 2

  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(row(page, "Rahul", "Asha")).toHaveCount(0);
  await expect(page.getByTestId("my-summary")).toHaveText(/You get back\s*₹700/);
  await expect(page.getByText("Rahul paid you ₹700")).toBeVisible();
  await expect.poll(() => stored(asha, groupId, ids)).toEqual([["Rahul", "Asha", 70000]]);

  // Rahul sees it on his phone: he owes nothing.
  const r = await phoneFor(browser, testInfo, rahul);
  const his = await r.newPage();
  await his.goto(`/g/${groupId}`);
  await expect(his.getByTestId("my-summary")).toHaveText("All settled");
  await Promise.all([context.close(), r.close()]);
});

test("Pay opens it for someone you owe; a part payment leaves the rest", async ({ browser }, testInfo) => {
  const { rahul, groupId, ids } = await setUp("part");
  const { context, page } = await openBalances(browser, testInfo, rahul, groupId);

  await page.getByRole("button", { name: "Pay Asha" }).click();
  await expect(page.getByTestId("settle-who")).toHaveText("You paid Asha");
  await amount(page).click(); // selects it all, so typing replaces it
  await page.keyboard.type("250.50");
  await expect(amount(page)).toHaveValue("250.50");
  await expect(page.getByTestId("settle-hint")).toHaveText("₹449.50 will still be owed.");
  await save(page).click();

  await expect(row(page, "Rahul", "Asha")).toHaveAttribute("data-amount", "₹449.50");
  await expect(page.getByTestId("my-summary")).toHaveText(/You owe\s*₹449.50/);
  await expect.poll(() => stored(rahul, groupId, ids)).toEqual([["Rahul", "Asha", 25050]]);

  // Still right after a reload, and the next one starts from what's left.
  await page.reload();
  await page.getByRole("tab", { name: "Balances" }).click();
  await settleButton(page, "You owe Asha ₹449.50").click();
  await expect(amount(page)).toHaveValue("449.50");
  await context.close();
});

test("the amount and date are checked, and Cancel records nothing", async ({ browser }, testInfo) => {
  const { asha, groupId, ids } = await setUp("fields");
  const { context, page } = await openBalances(browser, testInfo, asha, groupId);
  await settleButton(page, "Neha owes you ₹700").click();

  for (const bad of ["", "0", "abc", "-5", "1.234", "100000001"]) {
    await amount(page).fill(bad);
    await expect(save(page)).toBeDisabled();
  }
  await expect(page.getByTestId("settle-hint")).toContainText("₹10 crore");
  await amount(page).fill("800");
  await expect(page.getByTestId("settle-hint")).toHaveText("That's ₹100 more than is owed. The extra will show as owed back.");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  expect(await stored(asha, groupId, ids)).toEqual([]);

  // A fresh start next time; the chosen date is saved, and paying extra is allowed.
  await settleButton(page, "Neha owes you ₹700").click();
  await expect(amount(page)).toHaveValue("700");
  await amount(page).fill("800");
  await page.getByLabel("Date").fill("2025-03-04");
  await expect(page.getByRole("dialog")).toContainText("Tue, 4 Mar 2025");
  await save(page).click();
  await expect(row(page, "Asha", "Neha")).toHaveAttribute("data-amount", "₹100");
  await expect.poll(() => stored(asha, groupId, ids)).toEqual([["Neha", "Asha", 80000]]);
  const { data } = await asha.api.from("payments").select("payment_date").eq("group_id", groupId).single();
  expect(data!.payment_date).toBe("2025-03-04");
  await context.close();
});

test("anyone can record a payment between two others", async ({ browser }, testInfo) => {
  const { rahul, groupId, ids } = await setUp("others");
  const { context, page } = await openBalances(browser, testInfo, rahul, groupId);
  await settleButton(page, "Bilal owes Neha ₹300").click();
  await expect(page.getByTestId("settle-who")).toHaveText("Bilal paid Neha");
  await save(page).click();
  await expect(row(page, "Bilal", "Neha")).toHaveCount(0);
  await expect(page.getByTestId("my-summary")).toHaveText(/You owe\s*₹700/); // not Rahul's business
  await expect.poll(() => stored(rahul, groupId, ids)).toEqual([["Bilal", "Neha", 30000]]);
  await context.close();
});

test("paying every simplified payment settles the whole group", async ({ browser }, testInfo) => {
  const { asha, groupId, ids } = await setUp("simple");
  const { context, page } = await openBalances(browser, testInfo, asha, groupId);
  await page.getByRole("switch", { name: /Simplify/ }).click();
  await expect(page.getByTestId("debt-row")).toHaveCount(3); // Rahul 700, Neha 400, Bilal 300, all to Asha
  for (const left of [2, 1, 0]) {
    await page.getByRole("button", { name: /^Settle up:/ }).first().click();
    await expect(page.getByTestId("settle-hint")).toHaveText("This settles it in full.");
    await save(page).click();
    await expect(page.getByTestId("debt-row")).toHaveCount(left);
    await expect(page.getByRole("dialog")).toBeHidden();
  }
  await expect(page.getByRole("heading", { name: "All settled up" })).toBeVisible();
  await expect(page.getByTestId("my-summary")).toHaveText("All settled");
  await expect.poll(async () => (await stored(asha, groupId, ids)).length).toBe(3);
  await page.reload();
  await expect(page.getByTestId("my-summary")).toHaveText("All settled");
  await context.close();
});

test("Undo takes it back, even while a slow save is still on its way", async ({ browser }, testInfo) => {
  const { asha, groupId, ids } = await setUp("undo");
  const { context, page } = await openBalances(browser, testInfo, asha, groupId);
  const undo = page.getByRole("button", { name: "Undo" });

  await settleButton(page, "Rahul owes you ₹700").click();
  await save(page).click();
  await expect.poll(() => stored(asha, groupId, ids)).toHaveLength(1);
  await undo.click();
  await expect(row(page, "Rahul", "Asha")).toHaveAttribute("data-amount", "₹700");
  await expect.poll(() => stored(asha, groupId, ids)).toEqual([]);

  // Slow: Undo is tapped before the server has the payment.
  await page.route(CREATE, async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  const saved = page.waitForResponse((r) => r.url().includes("/rpc/create_payment"));
  const undone = page.waitForResponse((r) => r.url().includes("/rpc/delete_payment"));
  await settleButton(page, "Neha owes you ₹700").click();
  await save(page).click();
  await undo.click();
  await saved;
  await undone;
  await expect(row(page, "Neha", "Asha")).toHaveAttribute("data-amount", "₹700");
  expect(await stored(asha, groupId, ids)).toEqual([]);
  await context.close();
});

test("an Undo that fails keeps the payment and says so", async ({ browser }, testInfo) => {
  const { asha, groupId, ids } = await setUp("undofail");
  const { context, page } = await openBalances(browser, testInfo, asha, groupId);
  await page.route("**/rest/v1/rpc/delete_payment", (route) => route.abort("internetdisconnected"));
  await settleButton(page, "Rahul owes you ₹700").click();
  await save(page).click();
  await expect.poll(() => stored(asha, groupId, ids)).toHaveLength(1);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText(/Couldn't undo "Rahul paid you ₹700"/)).toBeVisible();
  await expect(row(page, "Rahul", "Asha")).toHaveCount(0);
  expect(await stored(asha, groupId, ids)).toHaveLength(1);
  await context.close();
});

test("a failed save keeps what was typed, and retrying never records it twice", async ({ browser }, testInfo) => {
  const { asha, groupId, ids } = await setUp("retry");
  const { context, page } = await openBalances(browser, testInfo, asha, groupId);

  // 1. No signal: the sheet comes back with what was typed.
  await page.route(CREATE, (route) => route.abort("internetdisconnected"), { times: 1 });
  await settleButton(page, "Rahul owes you ₹700").click();
  await amount(page).fill("500");
  await save(page).click();
  await expect(page.getByRole("alert")).toContainText("Not saved");
  await expect(amount(page)).toHaveValue("500");
  await expect(page.getByTestId("settle-hint")).toHaveText("₹200 will still be owed."); // the ₹700 is back
  await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);

  // 2. The server saves it, but neither the reply nor a refresh gets back. Then the amount is corrected.
  await page.route(
    CREATE,
    async (route) => {
      await route.fetch();
      await route.abort("connectionreset");
    },
    { times: 1 },
  );
  await page.route("**/rest/v1/payments?*", (route) => route.fulfill({ status: 500, json: { code: "XX000", message: "down" } }));
  const lost = page.waitForEvent("requestfailed", (r) => r.url().includes("/rpc/create_payment"));
  await save(page).click();
  await lost;
  await expect(page.getByRole("alert")).toContainText("Not saved");
  await expect(save(page)).toBeEnabled(); // a second failure must not lock Save
  expect(await stored(asha, groupId, ids)).toEqual([["Rahul", "Asha", 50000]]);
  await page.unroute("**/rest/v1/payments?*");
  await amount(page).fill("600");
  await save(page).dblclick(); // a double tap is still one save
  await expect(row(page, "Rahul", "Asha")).toHaveAttribute("data-amount", "₹100");
  await expect.poll(() => stored(asha, groupId, ids)).toEqual([["Rahul", "Asha", 60000]]);

  // The server has ₹200 for Neha, and correcting it to ₹300 fails: the refresh shows ₹200, which isn't what was typed.
  await page.route(
    CREATE,
    async (route) => {
      await route.fetch({ postData: { ...route.request().postDataJSON(), amount_paise: 20000 } });
      await route.continue();
    },
    { times: 1 },
  );
  await page.route("**/rest/v1/rpc/update_payment", (route) => route.abort("connectionreset"), { times: 1 });
  await settleButton(page, "Neha owes you ₹700").click();
  await amount(page).fill("300");
  await save(page).click();
  await expect(page.getByRole("alert")).toContainText("Not saved");
  await expect(amount(page)).toHaveValue("300");
  await save(page).click();
  await expect(row(page, "Neha", "Asha")).toHaveAttribute("data-amount", "₹400");
  await expect.poll(() => stored(asha, groupId, ids)).toEqual([["Rahul", "Asha", 60000], ["Neha", "Asha", 30000]]);

  // 3. The reply is lost but the refresh shows it was saved: nothing to retry.
  await page.route(
    CREATE,
    async (route) => {
      await route.fetch();
      await route.abort("connectionreset");
    },
    { times: 1 },
  );
  const refreshed = page.waitForResponse((r) => r.url().includes("/rest/v1/payments") && r.ok());
  await settleButton(page, "Neha owes you ₹400").click();
  await refreshed; // the refresh when the sheet opens
  const again = page.waitForResponse((r) => r.url().includes("/rest/v1/payments") && r.ok());
  await save(page).click();
  await again;
  await expect(row(page, "Neha", "Asha")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.waitForTimeout(500); // long enough for a wrong "Not saved" to show up
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByText("Not saved")).toHaveCount(0);
  expect(await stored(asha, groupId, ids)).toHaveLength(3);
  await context.close();
});

test("two payments at once: a slow one that fails doesn't take over the next one's sheet", async ({ browser }, testInfo) => {
  const { asha, groupId, ids } = await setUp("pair");
  const { context, page } = await openBalances(browser, testInfo, asha, groupId);
  let fail = () => {};
  const failing = new Promise<void>((resolve) => (fail = resolve));
  await page.route(
    CREATE,
    async (route) => {
      await failing;
      await route.abort("connectionreset");
    },
    { times: 1 },
  );
  await settleButton(page, "Rahul owes you ₹700").click();
  await save(page).click();
  await expect(row(page, "Rahul", "Asha")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toBeHidden();

  // Neha's is being typed when Rahul's fails.
  await settleButton(page, "Neha owes you ₹700").click();
  await amount(page).fill("300");
  fail();
  await expect(page.getByText(/Not saved: "Rahul paid you ₹700"/)).toBeVisible();
  await expect(page.getByTestId("settle-who")).toHaveText("Neha paid you");
  await expect(amount(page)).toHaveValue("300");
  await save(page).click();
  await expect(row(page, "Neha", "Asha")).toHaveAttribute("data-amount", "₹400");
  await expect(row(page, "Rahul", "Asha")).toHaveAttribute("data-amount", "₹700");

  // Rahul's is still there to finish.
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.getByTestId("settle-who")).toHaveText("Rahul paid you");
  await expect(page.getByRole("alert")).toContainText("Not saved");
  await save(page).click();
  await expect(row(page, "Rahul", "Asha")).toHaveCount(0);
  await expect.poll(() => stored(asha, groupId, ids)).toEqual([["Neha", "Asha", 30000], ["Rahul", "Asha", 70000]]);
  await context.close();
});

test("a payment that looks already recorded warns first, but can still be saved", async ({ browser }, testInfo) => {
  const { asha, rahul, groupId, ids } = await setUp("dup");
  const a = await openBalances(browser, testInfo, asha, groupId);
  const r = await openBalances(browser, testInfo, rahul, groupId);

  // Asha records it while Rahul's phone still shows the old balance.
  await settleButton(a.page, "Rahul owes you ₹700").click();
  await save(a.page).click();
  await expect.poll(() => stored(asha, groupId, ids)).toHaveLength(1);

  // Rahul goes to record the same thing: his phone catches up as the sheet opens.
  await r.page.getByRole("button", { name: "Pay Asha" }).click();
  await expect(r.page.getByTestId("settle-hint")).toHaveText("This isn't owed any more. Someone may have just recorded it.");
  await expect(amount(r.page)).toHaveValue("700"); // what he sees isn't changed under him
  await save(r.page).click();
  const warning = r.page.getByRole("alertdialog");
  await expect(warning).toContainText("Asha already recorded this ₹700 payment for today. Save it again?");
  await save(r.page).click(); // Save alone never gets past the warning
  await expect(warning).toBeVisible();
  await warning.getByRole("button", { name: "Go back" }).click();
  await expect(warning).toBeHidden();
  expect(await stored(asha, groupId, ids)).toHaveLength(1);

  // A different amount or day isn't a duplicate, so changing it clears the warning.
  await save(r.page).click();
  await expect(warning).toBeVisible();
  await amount(r.page).fill("701");
  await expect(warning).toBeHidden();
  await amount(r.page).fill("700");

  // Two equal payments can both be real.
  await save(r.page).click();
  await warning.getByRole("button", { name: "Save again" }).click();
  await expect(r.page.getByTestId("my-summary")).toHaveText(/You get back\s*₹700/);
  await expect.poll(() => stored(asha, groupId, ids)).toEqual([["Rahul", "Asha", 70000], ["Rahul", "Asha", 70000]]);
  await Promise.all([a.context.close(), r.context.close()]);
});

test("two people settling different debts at once both count", async ({ browser }, testInfo) => {
  const { asha, rahul, groupId, ids } = await setUp("both");
  const a = await openBalances(browser, testInfo, asha, groupId);
  const r = await openBalances(browser, testInfo, rahul, groupId);
  await settleButton(a.page, "Neha owes you ₹700").click();
  await r.page.getByRole("button", { name: "Pay Asha" }).click();
  await Promise.all([save(a.page).click(), save(r.page).click()]);
  await expect.poll(async () => (await stored(asha, groupId, ids)).length).toBe(2);
  await a.page.evaluate(() => document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));
  await expect(a.page.getByTestId("my-summary")).toHaveText("All settled");
  await expect(r.page.getByTestId("my-summary")).toHaveText("All settled");
  await Promise.all([a.context.close(), r.context.close()]);
});

test("someone with only a payment can't be removed, and settings say why", async ({ browser }, testInfo) => {
  const asha = await createDevUser("remove-asha", "Asha");
  const { data: groupId } = await asha.api.rpc("create_group", { group_name: "Goa trip", my_name: "Asha", other_names: ["Rahul"] });
  const { data: members } = await asha.api.from("members").select("id, display_name").eq("group_id", groupId);
  const id = (name: string) => members!.find((m) => m.display_name === name)!.id;
  const { error } = await asha.api.rpc("create_payment", {
    group_id: groupId, from_member_id: id("Rahul"), to_member_id: id("Asha"), amount_paise: 100,
  });
  expect(error).toBeNull();
  const context = await phoneFor(browser, testInfo, asha);
  const page = await context.newPage();
  await page.goto(`/g/${groupId}/settings`);
  await page.getByRole("button", { name: /^Remove/ }).click();
  await expect(page.getByText("Rahul is part of an expense or payment, so they can't be removed.")).toBeVisible();
  await context.close();
});

import type { Browser, Page, TestInfo } from "@playwright/test";
import { expect, test } from "./support/test";
import { cleanupDevUsers, closeDb, createDevUser, phoneFor, type DevUser } from "./support/dev-users";

test.beforeAll(cleanupDevUsers);
test.afterAll(async () => {
  await cleanupDevUsers();
  await closeDb();
});

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

/** Rahul owes Asha ₹700 for the villa and has paid ₹300 of it today. Both have joined. */
async function setUp(tag: string) {
  const asha = await createDevUser(`${tag}-asha`, "Asha");
  const rahul = await createDevUser(`${tag}-rahul`, "Rahul");
  const { data: groupId } = await asha.api.rpc("create_group", { group_name: "Goa trip", my_name: "Asha", other_names: ["Rahul"] });
  const ids: Record<string, string> = Object.fromEntries(
    ((await asha.api.from("members").select("id, display_name").eq("group_id", groupId)).data ?? []).map((m) => [m.display_name, m.id]),
  );
  const { data: code } = await asha.api.from("groups").select("invite_code").eq("id", groupId).single();
  expect((await rahul.api.rpc("join_group", { code: code!.invite_code, claim_member_id: ids.Rahul })).error).toBeNull();
  const villa = await asha.api.rpc("create_expense", {
    group_id: groupId, description: "Villa", payer_member_id: ids.Asha, total_paise: 70000, split_type: "unequal",
    shares: { [ids.Rahul]: 70000 }, expense_date: today(),
  });
  expect(villa.error).toBeNull();
  const paid = await rahul.api.rpc("create_payment", {
    group_id: groupId, from_member_id: ids.Rahul, to_member_id: ids.Asha, amount_paise: 30000, payment_date: today(),
  });
  expect(paid.error).toBeNull();
  return { asha, rahul, groupId: groupId as string, ids, paymentId: (paid.data as { id: string }).id };
}

async function openGroup(browser: Browser, testInfo: TestInfo, user: DevUser, groupId: string) {
  const context = await phoneFor(browser, testInfo, user);
  const page = await context.newPage();
  const hydrated = page.waitForRequest((r) => r.url().includes("/rest/v1/rpc/record_group_open"));
  await page.goto(`/g/${groupId}`);
  await hydrated;
  return { context, page };
}

async function stored(user: DevUser, id: string) {
  const { data, error } = await user.api.from("payments").select("amount_paise, payment_date, version, deleted_at").eq("id", id).maybeSingle();
  if (error) throw error;
  return data;
}

const row = (page: Page) => page.getByTestId("payment-row");
const open = (page: Page) => row(page).getByRole("button").click();
const amount = (page: Page) => page.getByLabel("Amount in rupees");
const save = (page: Page) => page.getByRole("button", { name: "Save", exact: true });
const summary = (page: Page) => page.getByTestId("my-summary");
const rpc = (name: string) => `**/rest/v1/rpc/${name}_payment`;

test("payments show among the expenses, from each person's side", async ({ browser }, testInfo) => {
  const { asha, rahul, groupId } = await setUp("plist");
  const his = await openGroup(browser, testInfo, rahul, groupId);
  await expect(row(his.page)).toContainText("You paid Asha");
  await expect(row(his.page)).toContainText("₹300");
  await expect(his.page.getByTestId("expense-row")).toHaveCount(1);
  // Newest first: the payment was added after the villa, on the same day.
  await expect(his.page.locator('[data-testid="payment-row"], [data-testid="expense-row"]').first()).toContainText("You paid Asha");

  const hers = await openGroup(browser, testInfo, asha, groupId);
  await expect(row(hers.page)).toContainText("Rahul paid you");

  // One recorded from Balances appears too, without a reload.
  await hers.page.getByRole("tab", { name: "Balances" }).click();
  await hers.page.getByRole("button", { name: "Settle up: Rahul owes you ₹400" }).click();
  await save(hers.page).click();
  await hers.page.getByRole("tab", { name: "Expenses" }).click();
  await expect(row(hers.page)).toHaveCount(2);
  await expect(row(hers.page).first()).toContainText("₹400");
  await Promise.all([his.context.close(), hers.context.close()]);
});

test("a group with only payments still lists them", async ({ browser }, testInfo) => {
  const { asha, groupId } = await setUp("ponly");
  const { data } = await asha.api.from("expenses").select("id").eq("group_id", groupId).single();
  expect((await asha.api.rpc("delete_expense", { expense_id: data!.id })).error).toBeNull();
  const { context, page } = await openGroup(browser, testInfo, asha, groupId);
  await expect(row(page)).toHaveCount(1);
  await expect(page.getByText("No expenses yet")).toHaveCount(0);
  await context.close();
});

test("correct the amount and date: the list and balances change at once, for everyone", async ({ browser }, testInfo) => {
  const { asha, rahul, groupId, paymentId } = await setUp("pedit");
  // Asha corrects what Rahul recorded: any member may.
  const { context, page } = await openGroup(browser, testInfo, asha, groupId);
  await expect(summary(page)).toHaveText(/You get back\s*₹400/);
  await open(page);
  await expect(page.getByRole("dialog", { name: "Edit payment" })).toBeVisible();
  await expect(page.getByTestId("settle-who")).toHaveText("Rahul paid you");
  await expect(amount(page)).toHaveValue("300");
  await expect(page.getByTestId("settle-hint")).toHaveText("");
  await amount(page).fill("250.50");
  await expect(page.getByTestId("settle-hint")).toHaveText("It was ₹300.");
  await page.getByLabel("Date").fill("2025-03-04");

  // Before the server has answered.
  let answer = () => {};
  const answered = new Promise<void>((resolve) => (answer = resolve));
  await page.route(rpc("update"), async (route) => {
    await answered;
    await route.continue();
  });
  await save(page).click();
  await expect(row(page)).toContainText("₹250.50");
  await expect(row(page)).toContainText("Saving…");
  await expect(row(page).getByRole("button")).toBeDisabled();
  await expect(summary(page)).toHaveText(/You get back\s*₹449.50/);
  await expect(page.getByRole("heading", { name: "Tue, 4 Mar 2025" })).toBeVisible();
  answer();
  await expect(row(page)).not.toHaveAttribute("data-pending");
  expect(await stored(asha, paymentId)).toEqual({ amount_paise: 25050, payment_date: "2025-03-04", version: 2, deleted_at: null });

  const his = await openGroup(browser, testInfo, rahul, groupId);
  await expect(summary(his.page)).toHaveText(/You owe\s*₹449.50/);

  // Editing the same one again starts from the new details.
  await open(page);
  await expect(amount(page)).toHaveValue("250.50");
  await expect(save(page)).toBeEnabled();
  await Promise.all([context.close(), his.context.close()]);
});

test("Save without a change, or Cancel, sends nothing", async ({ browser }, testInfo) => {
  const { rahul, groupId, paymentId } = await setUp("psame");
  const { context, page } = await openGroup(browser, testInfo, rahul, groupId);
  await open(page);
  await expect(page.getByRole("region", { name: "Pay with UPI" })).toHaveCount(0);
  await save(page).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await open(page);
  await amount(page).fill("0");
  await expect(save(page)).toBeDisabled();
  await amount(page).fill("999");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(row(page)).toContainText("₹300");
  expect((await stored(rahul, paymentId))?.version).toBe(1);
  await context.close();
});

test("a correction that matches another payment warns first", async ({ browser }, testInfo) => {
  const { rahul, groupId, ids, paymentId } = await setUp("pdup");
  const { error } = await rahul.api.rpc("create_payment", {
    group_id: groupId, from_member_id: ids.Rahul, to_member_id: ids.Asha, amount_paise: 10000, payment_date: today(),
  });
  expect(error).toBeNull();
  const { context, page } = await openGroup(browser, testInfo, rahul, groupId);
  await row(page).filter({ hasText: "₹300" }).getByRole("button").click();
  await amount(page).fill("100");
  await save(page).click();
  const warning = page.getByRole("alertdialog");
  await expect(warning).toContainText("You already recorded this ₹100 payment for today. Save anyway?");
  await warning.getByRole("button", { name: "Save anyway" }).click();
  await expect.poll(async () => (await stored(rahul, paymentId))?.amount_paise).toBe(10000);

  // Now that there are two alike, opening one and saving it as it is doesn't warn.
  await expect(row(page).first()).not.toHaveAttribute("data-pending");
  await row(page).first().getByRole("button").click();
  await save(page).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await context.close();
});

test("delete takes it out of the balances, and Undo brings it back", async ({ browser }, testInfo) => {
  const { asha, groupId, paymentId } = await setUp("pdel");
  const { context, page } = await openGroup(browser, testInfo, asha, groupId);
  await open(page);
  await page.getByRole("button", { name: "Delete payment" }).click();
  await expect(row(page)).toHaveCount(0);
  await expect(summary(page)).toHaveText(/You get back\s*₹700/);
  await expect(page.getByText('Deleted "Rahul paid you ₹300"')).toBeVisible();
  await expect.poll(async () => (await stored(asha, paymentId))?.deleted_at ?? null).not.toBeNull();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row(page)).toHaveCount(1);
  await expect(summary(page)).toHaveText(/You get back\s*₹400/);
  await expect.poll(async () => (await stored(asha, paymentId))?.deleted_at).toBeNull();
  await expect(row(page)).not.toHaveAttribute("data-pending");

  // Without Undo it stays deleted.
  await open(page);
  await page.getByRole("button", { name: "Delete payment" }).click();
  await expect.poll(async () => (await stored(asha, paymentId))?.version).toBe(4);
  await page.reload();
  await expect(summary(page)).toHaveText(/You get back\s*₹700/);
  await expect(row(page)).toHaveCount(0);
  await context.close();
});

test("Undo tapped while a slow delete is on its way still keeps the payment", async ({ browser }, testInfo) => {
  const { asha, groupId, paymentId } = await setUp("prace");
  const { context, page } = await openGroup(browser, testInfo, asha, groupId);
  await page.route(rpc("delete"), async (route) => {
    await new Promise((r) => setTimeout(r, 1200));
    await route.continue();
  });
  await open(page);
  await page.getByRole("button", { name: "Delete payment" }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row(page)).toHaveCount(1);
  await expect.poll(async () => (await stored(asha, paymentId))?.version, { timeout: 10_000 }).toBe(3);
  expect((await stored(asha, paymentId))?.deleted_at).toBeNull();
  await context.close();
});

test("a delete or an Undo that fails says so and shows what is true", async ({ browser }, testInfo) => {
  const { asha, groupId, paymentId } = await setUp("pdfail");
  const { context, page } = await openGroup(browser, testInfo, asha, groupId);
  await page.route(rpc("delete"), (route) => route.abort("internetdisconnected"));
  await open(page);
  await page.getByRole("button", { name: "Delete payment" }).click();
  await expect(page.getByText(/Couldn't delete "Rahul paid you ₹300"/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0); // nothing to undo
  await expect(row(page)).toHaveCount(1);
  expect((await stored(asha, paymentId))?.deleted_at).toBeNull();

  // The delete gets through but its answer is lost: that isn't a failure, and Undo works.
  await page.unroute(rpc("delete"));
  await page.route(rpc("delete"), async (route) => {
    await route.fetch();
    await route.abort("connectionreset");
  });
  await open(page);
  await page.getByRole("button", { name: "Delete payment" }).click();
  await expect.poll(async () => (await stored(asha, paymentId))?.deleted_at ?? null).not.toBeNull();
  await expect(row(page)).toHaveCount(0);
  await page.route("**/rest/v1/**", (route) => route.abort("internetdisconnected")); // no connection at all, so no refresh either
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText(/Couldn't bring back "Rahul paid you ₹300"/)).toBeVisible();
  await expect(row(page)).toHaveCount(0);
  await expect(summary(page)).toHaveText(/You get back\s*₹700/);
  await context.close();
});

test("a correction that fails is kept to try again; one whose answer got lost isn't asked about", async ({ browser }, testInfo) => {
  const { rahul, groupId, paymentId } = await setUp("pefail");
  const { context, page } = await openGroup(browser, testInfo, rahul, groupId);
  await page.route("**/rest/v1/**", (route) => route.abort("internetdisconnected")); // no connection at all, so no refresh either
  await open(page);
  await amount(page).fill("500");
  await save(page).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Your change is below; tap Save to try again.");
  await expect(amount(page)).toHaveValue("500");
  await expect(summary(page)).toHaveText(/You owe\s*₹400/); // back to what is true
  await page.unroute("**/rest/v1/**");
  await save(page).click();
  await expect.poll(async () => (await stored(rahul, paymentId))?.amount_paise).toBe(50000);
  await expect(row(page)).not.toHaveAttribute("data-pending");

  await page.route(rpc("update"), async (route) => {
    await route.fetch();
    await route.abort("connectionreset");
  });
  await open(page);
  await amount(page).fill("600");
  await save(page).click();
  await expect.poll(async () => (await stored(rahul, paymentId))?.amount_paise).toBe(60000);
  await expect(row(page)).not.toHaveAttribute("data-pending");
  await expect(row(page)).toContainText("₹600");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByRole("alert").filter({ hasText: "Not saved" })).toHaveCount(0);
  expect((await stored(rahul, paymentId))?.version).toBe(3);
  await context.close();
});

test("with the phone offline, nothing vanishes without saying so", async ({ browser }, testInfo) => {
  const { rahul, groupId, paymentId } = await setUp("poff");
  const { context, page } = await openGroup(browser, testInfo, rahul, groupId);
  const notSaved = page.getByRole("dialog").getByRole("alert");

  // Correcting one.
  await open(page);
  await amount(page).fill("500");
  await context.setOffline(true);
  await save(page).click();
  await expect(notSaved).toContainText("Check your connection");
  await expect(amount(page)).toHaveValue("500");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(row(page)).toContainText("₹300");

  // Deleting one.
  await open(page);
  await page.getByRole("button", { name: "Delete payment" }).click();
  await expect(page.getByText(/Couldn't delete "You paid Asha ₹300"/)).toBeVisible();
  await expect(row(page)).toHaveCount(1);

  // Recording one; it is saved once the connection is back.
  await page.getByRole("tab", { name: "Balances" }).click();
  await page.getByRole("button", { name: "Settle up: You owe Asha ₹400" }).click();
  await save(page).click();
  await expect(notSaved).toContainText("Check your connection");
  await context.setOffline(false);
  await save(page).click();
  await expect(summary(page)).toHaveText("All settled");
  await expect.poll(async () => (await rahul.api.from("payments").select("id").eq("group_id", groupId)).data?.length).toBe(2);
  expect((await stored(rahul, paymentId))?.version).toBe(1);
  await context.close();
});

test("a correction that fails while another sheet is open is offered, not forced", async ({ browser }, testInfo) => {
  const { rahul, groupId, paymentId } = await setUp("pbusy");
  const { context, page } = await openGroup(browser, testInfo, rahul, groupId);
  let fail = () => {};
  await page.route(rpc("update"), async (route) => {
    await new Promise<void>((resolve) => (fail = resolve));
    await route.abort("internetdisconnected");
  });
  const failed = page.getByText(/Not saved: your change to "You paid Asha ₹300"/);
  const failBehindAnotherSheet = async () => {
    const sent = page.waitForRequest(rpc("update"));
    await save(page).click();
    await sent;
    await page.getByRole("button", { name: "Add expense" }).click();
    await expect(page.getByLabel("What was it for?")).toBeVisible();
    fail();
    await expect(failed).toBeVisible();
    await expect(page.getByLabel("What was it for?")).toBeVisible(); // still theirs
  };

  await open(page);
  await amount(page).fill("500");
  await failBehindAnotherSheet();
  await page.getByRole("button", { name: "Open" }).click();
  const sheet = page.getByRole("dialog", { name: "Edit payment" });
  await expect(sheet.getByLabel("Amount in rupees")).toHaveValue("500");

  // Opening the payment itself deals with it too, so the message goes.
  await failBehindAnotherSheet();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await open(page);
  await expect(amount(page)).toHaveValue("300");
  await expect(failed).toHaveCount(0);
  expect((await stored(rahul, paymentId))?.version).toBe(1);
  await context.close();
});

test("two people correcting it at once: the second sees the first's change", async ({ browser }, testInfo) => {
  const { asha, rahul, groupId, paymentId } = await setUp("pconf");
  const { context, page } = await openGroup(browser, testInfo, asha, groupId);
  await open(page);
  const { error } = await rahul.api.rpc("update_payment", {
    payment_id: paymentId, expected_version: 1, amount_paise: 35000,
    ...(await (async () => {
      const { data } = await rahul.api.from("payments").select("from_member_id, to_member_id").eq("id", paymentId).single();
      return data!;
    })()),
  });
  expect(error).toBeNull();
  await amount(page).fill("500");
  await save(page).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("has changed since you opened it");
  await expect(amount(page)).toHaveValue("350");
  expect((await stored(asha, paymentId))?.amount_paise).toBe(35000);
  await amount(page).fill("500");
  await expect(page.getByTestId("settle-hint")).toHaveText("It was ₹350.");
  await save(page).click();
  await expect.poll(() => stored(asha, paymentId)).toMatchObject({ amount_paise: 50000, version: 3 });
  await context.close();
});

test("a conflict shows the latest details even while another payment is still saving", async ({ browser }, testInfo) => {
  const { asha, rahul, groupId, ids, paymentId } = await setUp("pconf2");
  const { context, page } = await openGroup(browser, testInfo, asha, groupId);
  let finish = () => {};
  await page.route(rpc("create"), async (route) => {
    await new Promise<void>((resolve) => (finish = resolve));
    await route.continue();
  });
  const { error } = await rahul.api.rpc("update_payment", {
    payment_id: paymentId, expected_version: 1, from_member_id: ids.Rahul, to_member_id: ids.Asha, amount_paise: 35000,
  });
  expect(error).toBeNull();

  // The sheet refreshes the group as it opens; keep Asha's phone on the old details.
  let stale = true;
  await page.route("**/rest/v1/payments?**", (route) => (stale ? route.abort() : route.continue()));
  await page.getByRole("tab", { name: "Balances" }).click();
  await page.getByRole("button", { name: "Settle up: Rahul owes you ₹400" }).click();
  await amount(page).fill("50");
  await save(page).click();
  await page.getByRole("tab", { name: "Expenses" }).click();
  await expect(row(page).filter({ hasText: "₹50" })).toHaveAttribute("data-pending", "true");
  await row(page).filter({ hasText: "₹300" }).getByRole("button").click();
  await amount(page).fill("500");
  stale = false;
  await save(page).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("has changed since you opened it");
  await expect(amount(page)).toHaveValue("350");
  finish();
  await context.close();
});

test("correcting one that someone else deleted says so", async ({ browser }, testInfo) => {
  const { asha, rahul, groupId, paymentId } = await setUp("pgone");
  const { context, page } = await openGroup(browser, testInfo, asha, groupId);
  await open(page);
  expect((await rahul.api.rpc("delete_payment", { payment_id: paymentId })).error).toBeNull();
  await amount(page).fill("500");
  await save(page).click();
  await expect(page.getByRole("alert").filter({ hasText: '"Rahul paid you ₹300" was deleted by someone else' })).toBeVisible();
  await expect(row(page)).toHaveCount(0);
  await expect(summary(page)).toHaveText(/You get back\s*₹700/);
  await context.close();
});

test("a payment just recorded can be corrected; its old Undo is gone", async ({ browser }, testInfo) => {
  const { rahul, groupId, paymentId } = await setUp("pundo");
  expect((await rahul.api.rpc("delete_payment", { payment_id: paymentId })).error).toBeNull();
  const { context, page } = await openGroup(browser, testInfo, rahul, groupId);
  await page.getByRole("tab", { name: "Balances" }).click();
  await page.getByRole("button", { name: "Settle up: You owe Asha ₹700" }).click();
  await save(page).click();
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  await page.getByRole("tab", { name: "Expenses" }).click();
  await open(page); // waits for it to be saved
  await amount(page).fill("650");
  await save(page).click();
  // Gone at once, not only when its 6 seconds are up.
  await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0, { timeout: 1000 });
  await expect(row(page)).toContainText("₹650");
  await expect(summary(page)).toHaveText(/You owe\s*₹50/);
  await context.close();
});

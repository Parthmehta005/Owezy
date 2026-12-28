import type { Browser, Page, TestInfo } from "@playwright/test";
import { expect, test } from "./support/test";
import { cleanupDevUsers, closeDb, createDevUser, phoneFor, type DevUser } from "./support/dev-users";

test.beforeAll(cleanupDevUsers);
test.afterAll(async () => {
  await cleanupDevUsers();
  await closeDb();
});

/** Rahul owes Asha ₹700 and Neha ₹200. Asha has joined, with a UPI ID unless told otherwise; Neha is a placeholder. */
async function setUp(tag: string, { upiId = "asha.k@okaxis" as string | null } = {}) {
  const asha = await createDevUser(`${tag}-asha`, "Asha");
  const rahul = await createDevUser(`${tag}-rahul`, "Rahul");
  if (upiId) expect((await asha.api.rpc("set_upi_id", { new_upi_id: upiId })).error).toBeNull();
  const { data: groupId } = await asha.api.rpc("create_group", { group_name: "Goa & back", my_name: "Asha", other_names: ["Rahul", "Neha"] });
  const ids: Record<string, string> = Object.fromEntries(
    ((await asha.api.from("members").select("id, display_name").eq("group_id", groupId)).data ?? []).map((m) => [m.display_name, m.id]),
  );
  const { data: code } = await asha.api.from("groups").select("invite_code").eq("id", groupId).single();
  expect((await rahul.api.rpc("join_group", { code: code!.invite_code, claim_member_id: ids.Rahul })).error).toBeNull();
  for (const [payer, paise] of [["Asha", 70000], ["Neha", 20000]] as const) {
    const { error } = await asha.api.rpc("create_expense", {
      group_id: groupId, description: `By ${payer}`, payer_member_id: ids[payer], total_paise: paise, split_type: "unequal", shares: { [ids.Rahul]: paise },
    });
    expect(error).toBeNull();
  }
  return { asha, rahul, groupId: groupId as string, ids };
}

async function balances(page: Page, groupId: string) {
  const hydrated = page.waitForRequest((r) => r.url().includes("/rest/v1/rpc/record_group_open"));
  await page.goto(`/g/${groupId}`);
  await hydrated;
  await page.getByRole("tab", { name: "Balances" }).click();
  await expect(page.getByTestId("debt-row").first()).toBeVisible();
}

/** Balances on a phone that notes the UPI links it is sent to, instead of opening an app. */
async function openBalances(browser: Browser, testInfo: TestInfo, user: DevUser, groupId: string) {
  const context = await phoneFor(browser, testInfo, user);
  const opened: string[] = [];
  await context.exposeFunction("noteUpiLink", (url: string) => opened.push(url));
  await context.addInitScript(() => {
    // Last in line, so a link the app itself stopped isn't counted.
    window.addEventListener("click", (e) => {
      const link = (e.target as Element).closest?.('a[href^="upi:"]');
      if (!link || e.defaultPrevented) return;
      e.preventDefault();
      (window as unknown as { noteUpiLink(url: string): void }).noteUpiLink(link.getAttribute("href")!);
    });
  });
  const page = await context.newPage();
  await balances(page, groupId);
  return { context, page, opened };
}

async function stored(user: DevUser, groupId: string) {
  const { data, error } = await user.api.from("payments").select("amount_paise").eq("group_id", groupId).is("deleted_at", null).order("created_at");
  if (error) throw error;
  return data.map((p) => p.amount_paise);
}

const payAsha = (page: Page) => page.getByRole("button", { name: "Pay Asha", exact: true });
const payLink = (page: Page) => page.getByRole("link", { name: /with UPI$/ });
const question = (page: Page) => page.getByRole("group", { name: "Did the payment go through?" });
const yes = (page: Page) => page.getByRole("button", { name: "Yes, record it" });
const bar = (page: Page) => page.getByTestId("ask-paid");
const amount = (page: Page) => page.getByLabel("Amount in rupees");
const CREATE = "**/rest/v1/rpc/create_payment";

test("pay with UPI: the app opens filled in, and Yes records it", async ({ browser }, testInfo) => {
  const { rahul, groupId } = await setUp("upay");
  const { context, page, opened } = await openBalances(browser, testInfo, rahul, groupId);
  await payAsha(page).click();
  await expect(question(page)).toBeHidden();
  await expect(payLink(page)).toHaveText("Pay ₹700 with UPI");

  // The link follows the amount typed; with no valid amount there is nothing to open.
  await amount(page).fill("");
  await expect(page.getByRole("button", { name: "Pay with UPI" })).toBeDisabled();
  await amount(page).fill("250.50");
  await payLink(page).click();
  await expect(question(page)).toBeVisible();
  expect(opened).toEqual(["upi://pay?pa=asha.k@okaxis&pn=Asha&am=250.50&cu=INR&tn=Goa%20back"]);
  await expect(payLink(page)).toHaveCount(0); // so it can't be paid twice by accident
  expect(await stored(rahul, groupId)).toEqual([]); // nothing until they say so

  await yes(page).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByTestId("my-summary")).toHaveText(/You owe\s*₹649.50/);
  await expect.poll(() => stored(rahul, groupId)).toEqual([25050]);
  await expect(bar(page)).toHaveCount(0);

  // Undo takes it back, and doesn't bring the question back with it.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => stored(rahul, groupId)).toEqual([]);
  await expect(bar(page)).toHaveCount(0);
  await context.close();
});

test("No records nothing, and they can try again", async ({ browser }, testInfo) => {
  const { rahul, groupId } = await setUp("uno");
  const { context, page, opened } = await openBalances(browser, testInfo, rahul, groupId);
  await payAsha(page).click();
  await payLink(page).click();
  await question(page).getByRole("button", { name: "No" }).click();
  await expect(question(page)).toBeHidden();
  await expect(payLink(page)).toBeVisible();
  await payLink(page).click();
  await question(page).getByRole("button", { name: "No" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(bar(page)).toHaveCount(0);
  expect(opened).toHaveLength(2);
  expect(await stored(rahul, groupId)).toEqual([]);
  await context.close();
});

test("the question survives Owezy being closed while they pay", async ({ browser }, testInfo) => {
  const { rahul, groupId } = await setUp("uclose");
  const { context, page, opened } = await openBalances(browser, testInfo, rahul, groupId);
  await payAsha(page).click();
  await amount(page).fill("300");
  await payLink(page).click();
  await expect(question(page)).toBeVisible();

  await balances(page, groupId); // the phone had closed it; they open it again
  await expect(bar(page)).toHaveText("Did you pay Asha ₹300?");

  // Paying someone else is a separate matter; paying Asha asks first, rather than offering to pay again.
  await page.getByRole("button", { name: "Pay Neha" }).click();
  await expect(page.getByTestId("settle-who")).toHaveText("You paid Neha");
  await expect(question(page)).toBeHidden();
  await page.getByRole("button", { name: "Cancel" }).click();
  await payAsha(page).click();
  await expect(question(page)).toBeVisible();
  await expect(payLink(page)).toHaveCount(0);

  // Closing isn't an answer.
  await page.getByRole("button", { name: "Close" }).click();
  await bar(page).click();
  await expect(amount(page)).toHaveValue("300");
  await yes(page).click();
  await expect.poll(() => stored(rahul, groupId)).toEqual([30000]);
  await expect(bar(page)).toHaveCount(0);
  await balances(page, groupId);
  await expect(bar(page)).toHaveCount(0);
  expect(opened).toHaveLength(1);
  await context.close();
});

test("a Yes that fails to save is kept, even if Owezy is then closed", async ({ browser }, testInfo) => {
  const { rahul, groupId } = await setUp("ufail");
  const { context, page } = await openBalances(browser, testInfo, rahul, groupId);
  await page.route(CREATE, (route) => route.abort());
  await payAsha(page).click();
  await payLink(page).click();
  await amount(page).fill("690"); // what they really paid
  await yes(page).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText('tap "Yes, record it" to try again', { timeout: 20_000 });
  await expect(payLink(page)).toHaveCount(0);

  await balances(page, groupId);
  await expect(bar(page)).toHaveText("Did you pay Asha ₹690?");
  await page.unroute(CREATE);
  await bar(page).click();
  await yes(page).click();
  await expect.poll(() => stored(rahul, groupId)).toEqual([69000]);
  await expect(bar(page)).toHaveCount(0);
  await context.close();
});

test("a Yes whose answer got lost is recorded once and not asked about again", async ({ browser }, testInfo) => {
  const { rahul, groupId } = await setUp("ulost");
  const { context, page } = await openBalances(browser, testInfo, rahul, groupId);
  await page.route(CREATE, async (route) => {
    await route.fetch(); // it reaches the server
    await new Promise(() => {}); // but the reply never comes
  });
  await payAsha(page).click();
  await payLink(page).click();
  await yes(page).click();
  await expect.poll(() => stored(rahul, groupId)).toEqual([70000]);
  await page.goto("about:blank");
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.goto(`/g/${groupId}`);
  await expect(page.getByTestId("my-summary")).toHaveText(/You owe\s*₹200/);
  await expect(bar(page)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes("upi-waiting")))).toEqual([]);
  expect(await stored(rahul, groupId)).toEqual([70000]);
  await context.close();
});

test("a payment that looks already made warns before the UPI app opens", async ({ browser }, testInfo) => {
  const { asha, rahul, groupId, ids } = await setUp("udup");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const { error } = await asha.api.rpc("create_payment", {
    group_id: groupId, from_member_id: ids.Rahul, to_member_id: ids.Asha, amount_paise: 30000, payment_date: today,
  });
  expect(error).toBeNull();
  const { context, page, opened } = await openBalances(browser, testInfo, rahul, groupId);
  const warning = page.getByRole("alertdialog");
  await payAsha(page).click();
  await amount(page).fill("300");
  await payLink(page).click();
  await expect(warning).toContainText("Asha already recorded this ₹300 payment for today. Pay again?");
  await expect(question(page)).toBeHidden();
  expect(opened).toEqual([]);
  await warning.getByRole("button", { name: "Go back" }).click();
  await expect(warning).toBeHidden();

  // Two equal payments can both be real.
  await payLink(page).click();
  await warning.getByRole("link", { name: "Pay again" }).click();
  await expect(question(page)).toBeVisible();
  expect(opened).toHaveLength(1);
  await yes(page).click();
  await warning.getByRole("button", { name: "Save again" }).click();
  await expect.poll(() => stored(rahul, groupId)).toEqual([30000, 30000]);
  await context.close();
});

test("only the person paying is offered UPI, and only if there is a UPI ID", async ({ browser }, testInfo) => {
  const { asha, rahul, groupId } = await setUp("uwho");
  const his = await openBalances(browser, testInfo, rahul, groupId);
  const upi = (page: Page) => page.getByRole("region", { name: "Pay with UPI" });

  // Neha has no UPI ID: the sheet works as before.
  await his.page.getByRole("button", { name: "Pay Neha" }).click();
  await expect(his.page.getByTestId("settle-who")).toHaveText("You paid Neha");
  await expect(upi(his.page)).toHaveCount(0);
  await his.page.getByRole("button", { name: "Cancel" }).click();

  // The ID can be copied, for a UPI app that won't take the link.
  await payAsha(his.page).click();
  await expect(upi(his.page).getByTestId("payee-upi-id")).toHaveText("asha.k@okaxis");
  if (testInfo.project.name === "android") {
    await his.context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await upi(his.page).getByRole("button", { name: "Copy UPI ID" }).click();
    await expect(upi(his.page).getByText("Copied")).toBeVisible();
    expect(await his.page.evaluate(() => navigator.clipboard.readText())).toBe("asha.k@okaxis");
  }

  // Asha records money coming in; there is nothing for her to pay.
  const hers = await openBalances(browser, testInfo, asha, groupId);
  await hers.page.getByRole("button", { name: "Settle up: Rahul owes you ₹700" }).click();
  await expect(hers.page.getByTestId("settle-who")).toHaveText("Rahul paid you");
  await expect(upi(hers.page)).toHaveCount(0);
  await Promise.all([his.context.close(), hers.context.close()]);
});

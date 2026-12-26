import { expect, test } from "./support/test";
import { cleanupDevUsers, closeDb, createDevUser, phoneFor, type DevUser } from "./support/dev-users";

test.beforeAll(cleanupDevUsers);
test.afterAll(async () => {
  await cleanupDevUsers();
  await closeDb();
});

const HINT = /Only people in your groups can see it/;

async function newGroup(user: DevUser, name: string, others: string[] = []) {
  const { data, error } = await user.api.rpc("create_group", { group_name: name, my_name: "Asha", other_names: others });
  if (error) throw error;
  return data as string;
}

/** Every member's UPI ID in a group, as `user` is allowed to see it. */
async function upiIds(user: DevUser, groupId: string) {
  const { data, error } = await user.api.from("members").select("display_name, upi_id").eq("group_id", groupId).order("sort_order");
  if (error) throw error;
  return data.map((m) => [m.display_name, m.upi_id]);
}

test("add, change and remove your UPI ID, for all your groups", async ({ browser }, testInfo) => {
  const asha = await createDevUser("upi-asha", "Asha");
  const goa = await newGroup(asha, "Goa trip", ["Rahul"]);
  const flat = await newGroup(asha, "Flat");
  const context = await phoneFor(browser, testInfo, asha);
  const page = await context.newPage();
  await page.goto(`/g/${goa}/settings`);

  const field = page.getByLabel("Your UPI ID (optional)");
  const form = page.locator("form").filter({ has: field });
  const save = form.getByRole("button", { name: "Save" });
  await expect(field).toHaveValue("");
  await expect(field).toHaveAttribute("inputmode", "email"); // a keyboard with "@"
  await expect(field).toHaveAttribute("autocapitalize", "none");
  await expect(form.getByText(HINT)).toBeVisible();
  await expect(save).toBeDisabled();

  // Capitals and spaces, as a phone keyboard adds them, are tidied.
  await field.fill(" Asha@OkAxis ");
  await save.click();
  await expect(form.getByRole("status")).toHaveText("Saved");
  await expect(save).toBeDisabled();
  expect(await upiIds(asha, goa)).toEqual([["Asha", "asha@okaxis"], ["Rahul", null]]);

  // It's the same in the other group; change it there.
  await page.goto(`/g/${flat}/settings`);
  await expect(field).toHaveValue("asha@okaxis");
  await field.fill("9876543210@ybl");
  await field.press("Enter");
  await expect(form.getByRole("status")).toHaveText("Saved");
  expect(await upiIds(asha, goa)).toEqual([["Asha", "9876543210@ybl"], ["Rahul", null]]);

  await field.fill("");
  await save.click();
  await expect(form.getByRole("status")).toHaveText("Removed");
  expect(await upiIds(asha, flat)).toEqual([["Asha", null]]);
  await page.reload();
  await expect(field).toHaveValue("");
  await context.close();
});

test("a wrong UPI ID is explained and not saved", async ({ browser }, testInfo) => {
  const asha = await createDevUser("upi-wrong", "Asha");
  const goa = await newGroup(asha, "Goa trip");
  await asha.api.rpc("set_upi_id", { new_upi_id: "asha@okaxis" });
  const context = await phoneFor(browser, testInfo, asha);
  const page = await context.newPage();
  await page.goto(`/g/${goa}/settings`);
  const field = page.getByLabel("Your UPI ID (optional)");
  const form = page.locator("form").filter({ has: field });
  await expect(field).toHaveValue("asha@okaxis");

  // Not while typing, only once they try to save or leave the field.
  await field.fill("asha@gmail.com");
  await expect(form.getByText(HINT)).toBeVisible();
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form.getByText("That looks like an email address. A UPI ID looks like asha@okaxis.")).toBeVisible();
  await expect(field).toHaveAttribute("aria-invalid", "true");

  await field.fill("asha");
  await expect(form.getByText(HINT)).toBeVisible();
  await field.blur();
  await expect(form.getByText(/^Enter a UPI ID like asha@okaxis/)).toBeVisible();
  expect(await upiIds(asha, goa)).toEqual([["Asha", "asha@okaxis"]]);

  await context.close();
});

test("only people in your groups can see it", async () => {
  const asha = await createDevUser("upi-see-asha", "Asha");
  const bilal = await createDevUser("upi-see-bilal", "Bilal");
  const goa = await newGroup(asha, "Goa trip", ["Bilal"]);
  await asha.api.rpc("set_upi_id", { new_upi_id: "asha@okaxis" });
  await bilal.api.rpc("set_upi_id", { new_upi_id: "bilal@ybl" });
  const { data: group } = await asha.api.from("groups").select("invite_code").eq("id", goa).single();

  expect(await upiIds(bilal, goa)).toEqual([]);
  const { data: preview } = await bilal.api.rpc("invite_preview", { code: group!.invite_code });
  expect(JSON.stringify(preview)).not.toContain("okaxis");

  await bilal.api.rpc("join_group", { code: group!.invite_code, claim_member_id: preview.unclaimed[0].id });
  expect(await upiIds(bilal, goa)).toEqual([["Asha", "asha@okaxis"], ["Bilal", "bilal@ybl"]]);

  await bilal.api.from("members").update({ user_id: null }).eq("group_id", goa).eq("user_id", bilal.id);
  expect(await upiIds(bilal, goa)).toEqual([]);
  expect(await upiIds(asha, goa)).toEqual([["Asha", "asha@okaxis"], ["Bilal", null]]);
});

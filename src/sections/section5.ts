import type { FillContext } from "../fieldResolver.js";
import { fillField } from "../fieldResolver.js";
import { screenshotSection, waitForSelectorVisible } from "../formUtils.js";

const SECTION = "section5";

export async function runSection5(ctx: FillContext): Promise<void> {
  const { page, form, config } = ctx;
  const data = ctx.applicant;

  await waitForSelectorVisible(
    form,
    '[id="txtTelephonePayment"], [id="ddlBank"], [name="finTelephonePayments"], input[name="telephonePayments"], app-select[name="clientBank"]'
  );
  await screenshotSection(page, form, ctx.screenshotDir, SECTION, "before", config);

  await fillField(ctx, {
    name: "Telephone payment",
    section: SECTION,
    labels: ["Telephone payment", "Telephone", "Phone payment"],
    role: "textbox",
    type: "text",
    names: ["finTelephonePayments", "telephonePayments"],
    ids: ["txtTelephonePayment"],
  }, data.telephoneExpense);

  await fillField(ctx, {
    name: "Transport costs",
    section: SECTION,
    labels: ["Transport costs", "Transport", "Travel costs"],
    role: "textbox",
    type: "text",
    names: ["finTransportCosts", "transportCosts"],
    ids: ["txtTransportCosts"],
  }, data.transportExpense);

  await fillField(ctx, {
    name: "Food/entertainment",
    section: SECTION,
    labels: ["Food/entertainment", "Food and entertainment", "Food entertainment"],
    synonyms: ["Food", "Entertainment"],
    role: "textbox",
    type: "text",
    names: ["finFoodEntertainmentCosts", "foodEntertainmentCosts"],
    ids: ["txtFoodEntertainmentCosts"],
  }, data.foodExpense);

  await fillField(ctx, {
    name: "Bank",
    section: SECTION,
    labels: ["Bank"],
    role: "combobox",
    type: "select",
    names: ["clientBank"],
    ids: ["ddlBank"],
  }, data.bank);

  await new Promise((resolve) => setTimeout(resolve, 1200));

  await fillField(ctx, {
    name: "Account type",
    section: SECTION,
    labels: ["Account type"],
    role: "combobox",
    type: "select",
    names: ["clientBankAccountType"],
    ids: ["clientBankDdlAccountType"],
  }, data.accountType);

  await fillField(ctx, {
    name: "Account holder",
    section: SECTION,
    labels: ["Account holder", "Account holder name"],
    role: "textbox",
    type: "text",
    names: ["clientBankAccountHolderName"],
    ids: ["clientBankTxtAccountHolderName"],
  }, data.accountHolder);

  const zeroFilled = await fillField(ctx, {
    name: "Unnamed zero field",
    section: SECTION,
    labels: ["Account number", "Other payments"],
    role: "textbox",
    type: "text",
    names: ["clientBankAccountNumber"],
    ids: ["clientBankTxtAccountNumber"],
  }, "0");
  if (!zeroFilled) {
    console.warn("  [section5] Account number zero field not found — may not be present on this form version");
  }

  await fillField(ctx, {
    name: "Account holder different",
    section: SECTION,
    labels: ["Account holder different", "Is the account holder different", "Different account holder", "Payee entity"],
    type: "select",
    names: ["clientBanklblPayeeEntityNumberIndicator"],
    ids: ["clientBanklblPayeeEntityNumberIndicator"],
  }, "No", { fallbackToFirst: true });

  await screenshotSection(page, form, ctx.screenshotDir, SECTION, "after", config);
}

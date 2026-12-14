import type { FillContext } from "../fieldResolver.js";
import { fillField } from "../fieldResolver.js";
import { clickNextAndWait, domClick, screenshotSection, waitForSelectorVisible } from "../formUtils.js";

const SECTION = "section2";

export async function runSection2(ctx: FillContext): Promise<void> {
  const { page, form, config } = ctx;
  const data = ctx.applicant;

  const legacyVehicle = form
    .locator('[id="ddlcarChoiceInd"], [id="txtVehicleMaxPriceRange"]')
    .filter({ visible: true });
  const legacyReady = await legacyVehicle.first().isVisible().catch(() => false);
  if (legacyReady) {
    await waitForSelectorVisible(form, '[id="ddlcarChoiceInd"], [id="txtVehicleMaxPriceRange"]');
  } else {
    const looking = form.getByRole("radio", { name: /still looking/i }).filter({ visible: true }).first();
    await looking.waitFor({ state: "visible", timeout: 15000 });
    await domClick(looking);
    await form
      .locator('input[name="VehicleMaxPriceRange"]')
      .filter({ visible: true })
      .first()
      .waitFor({ state: "visible", timeout: 15000 });
  }
  await screenshotSection(page, form, ctx.screenshotDir, SECTION, "before", config);

  if (legacyReady) {
  await fillField(ctx, {
    name: "Know which vehicle you want",
    section: SECTION,
    labels: ["Know which vehicle", "vehicle you want", "Do you know which vehicle"],
    type: "select",
    names: ["carChoiceInd"],
    ids: ["ddlcarChoiceInd"],
  }, "No", { fallbackToFirst: true });
  }

  // Seriti requires a numeric max price; Form often omits it. Standing default unblocks Next.
  const maxPrice = String(data.maxPrice || "").trim() || "350000";
  await fillField(ctx, {
    name: "Max price range",
    section: SECTION,
    labels: ["Max price", "Maximum price", "price range"],
    synonyms: ["Max price range"],
    role: "textbox",
    type: "text",
    names: ["VehicleMaxPriceRange"],
    ids: ["txtVehicleMaxPriceRange"],
  }, maxPrice);

  if (legacyReady) {
  await fillField(ctx, {
    name: "Payment day",
    section: SECTION,
    labels: ["Payment day", "Preferred payment day"],
    type: "select",
    names: ["PaymentDay"],
    ids: ["ddlPaymentDay"],
  }, "25", { fallbackToFirst: true });
  } else {
    const day = form.locator("button.ds-select-trigger").filter({ visible: true }).last();
    await domClick(day);
    const option = form.getByRole("option", { name: /^25$/ }).first();
    await option.waitFor({ state: "visible", timeout: 8000 });
    await domClick(option);
  }

  await screenshotSection(page, form, ctx.screenshotDir, SECTION, "after", config);

  if (!config.dryRun) {
    await clickNextAndWait(
      form,
      config,
      '[id="txtClientFirstName"], input[name="ClientFirstName"], input[name="clientFirstName"], input[name="firstName"]',
      "Deal Information"
    );
  }
}

import type { FillContext } from "../fieldResolver.js";
import { fillField } from "../fieldResolver.js";
import { clickNextAndWait, screenshotSection, syncAddressFromPostal, waitForSelectorVisible, waitForSelectOptions } from "../formUtils.js";
import type { FormScope } from "../formUtils.js";
import { isSelfEmployed } from "../intake/seritiOptions.js";

async function waitForVisibleSelectOptions(form: FormScope, selector: string): Promise<void> {
  const locator = form.locator(selector);
  if ((await locator.count()) === 0) return;
  if (!(await locator.isVisible().catch(() => false))) return;
  await waitForSelectOptions(locator);
}

const SECTION = "section4";

export async function runSection4(ctx: FillContext): Promise<void> {
  const { page, form, config } = ctx;
  const data = ctx.applicant;
  await waitForSelectorVisible(
    form,
    '[id="txtemployerName"], [id="ddlIndustry"], input[name="empEmployerName"], app-select[name="industry"]'
  );
  await screenshotSection(page, form, ctx.screenshotDir, SECTION, "before", config);

  await fillField(ctx, {
    name: "Industry",
    section: SECTION,
    labels: ["Industry"],
    role: "combobox",
    type: "select",
    names: ["industry"],
    ids: ["ddlIndustry"],
  }, data.industry);

  await waitForVisibleSelectOptions(form, '[id="ddlOccupation"]');
  await fillField(ctx, {
    name: "Occupation",
    section: SECTION,
    labels: ["Occupation", "Job title"],
    role: "combobox",
    type: "select",
    names: ["occupation"],
    ids: ["ddlOccupation"],
  }, data.occupation);

  await waitForVisibleSelectOptions(form, '[id="ddlLevel"]');
  await fillField(ctx, {
    name: "Level",
    section: SECTION,
    labels: ["Level", "Skill level", "Worker level"],
    role: "combobox",
    type: "select",
    names: ["level"],
    ids: ["ddlLevel"],
  }, data.employeeLevel);

  await fillField(ctx, {
    name: "Employer name",
    section: SECTION,
    labels: ["Employer name", "Employer", "Company name"],
    role: "textbox",
    type: "text",
    names: ["empEmployerName"],
    ids: ["txtemployerName"],
  }, data.employerName);

  await fillField(ctx, {
    name: "Telephone number",
    section: SECTION,
    labels: ["Telephone number", "Work telephone", "Employer phone", "Work phone"],
    role: "textbox",
    type: "text",
    names: ["workTelephoneNumber"],
    ids: ["txtempTelephoneNumber"],
  }, data.employerPhone);

  const selfEmployed = isSelfEmployed(data.occupation, data.industry, data.employerName);
  const workProvince = selfEmployed
    ? data.employerProvince || data.province
    : data.employerProvince;

  await fillField(ctx, {
    name: "Work province",
    section: SECTION,
    labels: ["Province"],
    role: "combobox",
    type: "select",
    names: ["clientEmpAddressProvince"],
    ids: ["clientEmpAddressDdlClientProvince"],
  }, workProvince);

  const workPostalNeedle = selfEmployed
    ? data.employerPostalCode || data.postalCode
    : data.employerPostalCode;
  const workPostalHint = selfEmployed
    ? data.employerAddress || data.addressLine1
    : data.employerAddress;
  await fillField(ctx, {
    name: "Work postal code",
    section: SECTION,
    labels: ["Postal code", "Work postal code", "Employer postal code"],
    role: "textbox",
    type: "postal",
    postalHint: workPostalHint,
    postalProvince: workProvince,
    names: ["clientEmpAddress"],
    ids: ["clientEmpAddress_value"],
  }, workPostalNeedle);

  const workAddressLine = await syncAddressFromPostal(
    form,
    "clientEmpAddress_value",
    selfEmployed ? data.employerAddress || data.addressLine1 : data.employerAddress
  );
  await fillField(ctx, {
    name: "Work address line 1",
    section: SECTION,
    labels: ["Address line 1", "Work address", "Employer address"],
    role: "textbox",
    type: "text",
    names: ["clientEmpAddressAddressLine1"],
    ids: ["clientEmpAddressTxtClientAddressLine1"],
  }, workAddressLine);

  await waitForSelectorVisible(
    form,
    'input[id*="empAddressStartDate"], input[name="employerStartDate"], input[placeholder="DD MMM YYYY"]'
  );
  await fillField(ctx, {
    name: "Employment start date",
    section: SECTION,
    labels: [
      "When did you start working here",
      "Employment start date",
      "Employed since",
      "Start date",
      "Date started employment",
    ],
    role: "textbox",
    type: "date",
    names: ["employerStartDate"],
    ids: ["empAddressStartDate"],
  }, data.employmentStartDate);

  await fillField(ctx, {
    name: "Salary day",
    section: SECTION,
    labels: ["Salary day", "Pay day", "Payment day"],
    type: "select",
    names: ["salaryDay"],
    ids: ["ddlSalaryDay"],
  }, "25", { fallbackToFirst: true });

  await fillField(ctx, {
    name: "Gross monthly",
    section: SECTION,
    labels: ["Gross monthly", "Gross salary", "Gross income", "Basic salary"],
    role: "textbox",
    type: "text",
    names: ["finBasicSalary", "basicSalary"],
    ids: ["txtBasicSalary"],
  }, data.grossMonthly);

  await fillField(ctx, {
    name: "Nett salary",
    section: SECTION,
    labels: ["Nett salary", "Net salary", "Net income", "Take home"],
    role: "textbox",
    type: "text",
    names: ["finPayslipNettSalary", "nettSalary"],
    ids: ["txtNettSalary"],
  }, data.nettSalary);

  await screenshotSection(page, form, ctx.screenshotDir, SECTION, "after", config);

  if (!config.dryRun) {
    await clickNextAndWait(
      form,
      config,
      '[id="txtTelephonePayment"], [id="ddlBank"], [name="finTelephonePayments"], input[name="telephonePayments"], app-select[name="clientBank"]',
      "Work & Salary"
    );
  }
}

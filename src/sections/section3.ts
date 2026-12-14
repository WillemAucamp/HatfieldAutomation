import type { FillContext } from "../fieldResolver.js";
import { fillField } from "../fieldResolver.js";
import { requiresSpouse } from "../transforms.js";
import {
  clickNextAndWait,
  matchSelectOption,
  screenshotSection,
  syncAddressFromPostal,
  waitForSelectorVisible,
} from "../formUtils.js";

const SECTION = "section3";

async function fillModernIdentity(
  form: FillContext["form"],
  which: "first" | "last",
  idNumber: string
): Promise<boolean> {
  const target = await form.locator("body").evaluate(
    (body, packed: { source: string; which: "first" | "last"; idNumber: string }) => {
      const pick = new Function(`return (${packed.source})`)() as (
        root: HTMLElement,
        args: { which: "first" | "last"; idNumber: string }
      ) => string;
      return pick(body as HTMLElement, { which: packed.which, idNumber: packed.idNumber });
    },
    {
      which,
      idNumber,
      source: `function pick(body, args) {
        var shown = function (el) {
          var rect = el.getBoundingClientRect();
          return rect.width > 1 && rect.height > 1;
        };
        var inputs = [];
        var all = body.querySelectorAll('[data-placeholder="ID/Passport Number"] input');
        for (var i = 0; i < all.length; i++) if (shown(all[i])) inputs.push(all[i]);
        if (!inputs.length) return "";
        if (args.which === "last" && inputs.length < 2) return "";
        var input = args.which === "first" ? inputs[0] : inputs[inputs.length - 1];
        var node = input;
        var button = null;
        while (node) {
          var idsHere = [];
          var nested = node.querySelectorAll('[data-placeholder="ID/Passport Number"] input');
          for (var n = 0; n < nested.length; n++) if (shown(nested[n])) idsHere.push(nested[n]);
          if (idsHere.length === 1) {
            button = node.querySelector("app-select:not([name]) button.ds-select-trigger");
            if (button) break;
          }
          node = node.parentElement;
        }
        if (button) button.click();
        input.dataset.hatfieldIdTarget = args.which;
        return "ready";
      }`,
    }
  );
  if (!target) return false;

  await form.locator("body").evaluate(() => {
    const options = [...document.querySelectorAll("[role='option']")].filter((option) => {
      const rect = option.getBoundingClientRect();
      return rect.width > 1 && rect.height > 1;
    });
    const hit =
      options.find((option) => /rsa|sa id|id document|identity/i.test(option.textContent || "")) ||
      options[1] ||
      options[0];
    if (!hit) return;
    for (const type of ["mousedown", "mouseup", "click"]) {
      hit.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
    }
  });

  await form.locator("body").evaluate((body, value) => {
    const input = body.querySelector(
      `[data-placeholder="ID/Passport Number"] input[data-hatfield-id-target]`
    ) as HTMLInputElement | null;
    if (!input) return;
    input.focus();
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    delete input.dataset.hatfieldIdTarget;
  }, idNumber);
  return true;
}

export async function runSection3(ctx: FillContext): Promise<void> {
  const { page, form, config } = ctx;
  const data = ctx.applicant;

  await waitForSelectorVisible(
    form,
    '[id="txtClientFirstName"], input[name="ClientFirstName"], input[name="clientFirstName"], input[name="firstName"]'
  );
  await screenshotSection(page, form, ctx.screenshotDir, SECTION, "before", config);

  await fillField(ctx, {
    name: "Title",
    section: SECTION,
    labels: ["Title"],
    role: "combobox",
    type: "select",
    names: ["clientTitle"],
    ids: ["ddlClientTitle"],
  }, data.title);

  await fillField(ctx, {
    name: "First name",
    section: SECTION,
    labels: ["First name", "Given name"],
    synonyms: ["Name"],
    role: "textbox",
    type: "text",
    names: ["clientFirstName"],
    ids: ["txtClientFirstName"],
  }, data.firstName);

  await fillField(ctx, {
    name: "Surname",
    section: SECTION,
    labels: ["Surname", "Last name", "Family name"],
    role: "textbox",
    type: "text",
    names: ["clientLastName"],
    ids: ["txtClientLastName"],
  }, data.surname);

  async function fillInitials(): Promise<void> {
    if (!data.initials) return;
    await fillField(ctx, {
      name: "Initials",
      section: SECTION,
      labels: ["Initials", "Initial"],
      role: "textbox",
      type: "text",
      names: ["clientInitials"],
      ids: ["txtClientInitials", "txtInitials"],
    }, data.initials);
  }

  await fillInitials();
  const modernApplicantId = await fillModernIdentity(form, "first", data.idNumber);
  if (!modernApplicantId) {
  // Name entry recreates identity controls with a new numeric prefix (71_IdType → 72_IdType).
  await waitForSelectorVisible(form, '[id$="_IdType"], [id$="_IdNumber"]');

  await fillField(ctx, {
    name: "ID type",
    section: SECTION,
    labels: ["ID type", "Identity type", "Identification type"],
    role: "combobox",
    type: "select",
    names: ["_IdType", "IdType"],
    ids: ["_IdType", "IdType"],
  }, "RSA", { fallbackToFirst: true });

  await fillField(ctx, {
    name: "ID number",
    section: SECTION,
    labels: ["ID number", "Identity number", "Identification number"],
    role: "textbox",
    type: "text",
    names: ["_IdNumber", "IdNumber"],
    ids: ["_IdNumber", "IdNumber"],
  }, data.idNumber);
  }

  // Seriti often blanks Initials when identity controls recreate — fill again.
  await fillInitials();

  await fillField(ctx, {
    name: "Educational level",
    section: SECTION,
    labels: ["Educational level", "Education level", "Education"],
    role: "combobox",
    type: "select",
    names: ["clientEducationLevel"],
    ids: ["ddlClientEducationLevel"],
  }, data.educationalLevel);

  await fillField(ctx, {
    name: "Citizenship country",
    section: SECTION,
    labels: ["Country of Citizenship", "Citizenship", "Nationality"],
    role: "combobox",
    type: "select",
    names: ["clientCitizenshipCountryId"],
    ids: ["ddlClientCitizenshipCountryId"],
  }, "South Africa", { fallbackToFirst: true });

  await fillField(ctx, {
    name: "Mobile number",
    section: SECTION,
    labels: ["Mobile number", "Mobile", "Cell number", "Cellphone"],
    role: "textbox",
    type: "text",
    names: ["clientMobileNumber"],
    ids: ["txtClientMobileNumber"],
  }, data.mobile);

  await fillField(ctx, {
    name: "Foreign birthplace",
    section: SECTION,
    labels: ["Foreign birthplace", "born outside", "foreign country", "foreign affiliation"],
    type: "select",
    names: ["foreignAffiliationInd"],
    ids: ["foreignAffiliationInd"],
  }, "No", { fallbackToFirst: true });

  await fillField(ctx, {
    name: "Province",
    section: SECTION,
    labels: ["Province"],
    role: "combobox",
    type: "select",
    names: ["clientPhysicalAddressProvince"],
    ids: ["clientPhysicalAddressDdlClientProvince"],
  }, data.province);

  await fillField(ctx, {
    name: "Postal code",
    section: SECTION,
    labels: ["Postal code", "Post code", "Zip code"],
    role: "textbox",
    type: "postal",
    postalHint: data.addressLine1,
    postalProvince: data.province,
    names: ["clientPhysicalAddress"],
    ids: ["clientPhysicalAddress_value"],
  }, data.postalCode);
  const addressLine = await syncAddressFromPostal(form, "clientPhysicalAddress_value", data.addressLine1);
  await fillField(ctx, {
    name: "Address line 1",
    section: SECTION,
    labels: ["Address line 1", "Address", "Street address", "Residential address"],
    role: "textbox",
    type: "text",
    names: ["clientPhysicalAddressAddressLine1"],
    ids: ["clientPhysicalAddressTxtClientAddressLine1"],
  }, addressLine);

  await fillField(ctx, {
    name: "Date started living here",
    section: SECTION,
    labels: [
      "Date started living here",
      "Living here since",
      "Residency start",
      "When did you start living",
    ],
    role: "textbox",
    type: "date",
    names: ["clientPhysicalAddressDate"],
    ids: ["txtClientPhysicalAddressDate"],
  }, data.residencyStartDate);

  await fillField(ctx, {
    name: "Marital status",
    section: SECTION,
    labels: ["Marital status"],
    role: "combobox",
    type: "select",
    names: ["clientMaritalStatus"],
    ids: ["ddlClientMaritalStatus"],
  }, data.maritalStatus);
  // Anything except Single expands Marriage Type/Date + Spouse name/ID
  // (no spouse mobile on this Seriti build). ID Type is always RSA ID.
  if (requiresSpouse(data.maritalStatus)) {
    await waitForSelectorVisible(
      form,
      '[id*="txtClientMarriageDate"], [id*="clientMarriageDate"], [id="txtSpouseFirstName"], [id="ddlClientMarriageType"]',
      15000
    ).catch(() => undefined);

    const spouse = String(data.spouseFullName || "").trim();
    const spouseParts = spouse.split(/\s+/).filter(Boolean);
    const spouseFirst = spouseParts.slice(0, -1).join(" ") || spouseParts[0] || "";
    const spouseLast = spouseParts.length > 1 ? spouseParts[spouseParts.length - 1]! : "";

    // Marriage type (ANC/COP) — Form does not collect; pick first Seriti option.
    await fillField(ctx, {
      name: "Marriage type",
      section: SECTION,
      labels: ["Marriage type", "Type of marriage"],
      role: "combobox",
      type: "select",
      names: ["clientMarriageType"],
      ids: ["ddlClientMarriageType"],
    }, "Out of community", { fallbackToFirst: true });

    // Live id is txtClientMarriageDate_<timestamp>.
    if (data.maritalDate) {
      await fillField(ctx, {
        name: "Marital date",
        section: SECTION,
        labels: ["Marital date", "Marital Date", "Date of marriage", "Marriage date"],
        role: "textbox",
        type: "date",
        names: ["clientMarriageDate", "MarriageDate"],
        ids: ["txtClientMarriageDate", "clientMarriageDate", "MarriageDate"],
      }, data.maritalDate);
    }

    if (spouseFirst) {
      await fillField(ctx, {
        name: "Spouse first name",
        section: SECTION,
        labels: ["Spouse first name", "Spouse First Name", "Spouse name"],
        role: "textbox",
        type: "text",
        names: ["spouseFirstName"],
        ids: ["txtSpouseFirstName"],
      }, spouseFirst);
    }
    if (spouseLast) {
      await fillField(ctx, {
        name: "Spouse surname",
        section: SECTION,
        labels: ["Spouse surname", "Spouse last name", "Spouse Last Name"],
        role: "textbox",
        type: "text",
        names: ["spouseLastName"],
        ids: ["txtSpouseLastName"],
      }, spouseLast);
    }

    // Spouse identity uses the same *_IdType / *_IdNumber pattern as the applicant
    // (e.g. 891_IdType). The new wizard uses a second ID/Passport block instead.
    const modernSpouseId = data.spouseId
      ? await fillModernIdentity(form, "last", data.spouseId)
      : false;
    if (modernSpouseId) {
      console.log(`  [section3] Spouse ID number filled (${data.spouseId?.length ?? 0} digits)`);
    }
    if (!modernSpouseId) {
    await waitForSelectorVisible(form, '[id$="_IdType"]', 10000).catch(() => undefined);
    const idTypes = form.locator('[id$="_IdType"]').filter({ visible: true });
    const idNumbers = form.locator('[id$="_IdNumber"]').filter({ visible: true });
    const idTypeCount = await idTypes.count();
    const idNumberCount = await idNumbers.count();
    if (idTypeCount >= 2) {
      const spouseIdType = idTypes.nth(idTypeCount - 1);
      const match = await matchSelectOption(spouseIdType, "RSA", {
        fieldName: "Spouse ID type",
        fallbackToFirst: true,
      });
      await spouseIdType.selectOption({ value: match.value });
      console.log(`  [section3] Spouse ID type => ${match.text || match.value}`);
    }
    if (data.spouseId && idNumberCount >= 2) {
      const spouseIdInput = idNumbers.nth(idNumberCount - 1);
      await spouseIdInput.fill(data.spouseId);
      await spouseIdInput.evaluate((el, val) => {
        const input = el as HTMLInputElement;
        if (input.value !== val) input.value = val;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }, data.spouseId);
      console.log(`  [section3] Spouse ID number filled (${data.spouseId.length} digits)`);
    }
    }
  }

  await fillField(ctx, {
    name: "Next of kin name",
    section: SECTION,
    labels: ["Next of kin name", "Next of kin first name", "Kin name"],
    role: "textbox",
    type: "text",
    names: ["relativeFirstName"],
    ids: ["txtRelativeFirstName"],
  }, data.nextOfKinName);

  await fillField(ctx, {
    name: "Next of kin surname",
    section: SECTION,
    labels: ["Next of kin surname", "Kin surname"],
    role: "textbox",
    type: "text",
    names: ["relativeLastName"],
    ids: ["txtRelativeLastName"],
  }, data.nextOfKinSurname);

  if (data.nextOfKinPhone) {
    await fillField(ctx, {
      name: "Next of kin mobile",
      section: SECTION,
      labels: ["Next of kin mobile", "Kin mobile", "Relative mobile"],
      role: "textbox",
      type: "text",
      names: ["relativeMobileNumber"],
      ids: ["txtRelativeMobileNumber"],
    }, data.nextOfKinPhone);
  }

  await fillField(ctx, {
    name: "Next of kin relationship",
    section: SECTION,
    labels: ["Next of kin relationship", "Relationship", "Kin relationship"],
    role: "combobox",
    type: "select",
    names: ["relativeRelation"],
    ids: ["ddlRelativeRelation"],
  }, data.nextOfKinRelationship, { fallbackToFirst: true });

  await screenshotSection(page, form, ctx.screenshotDir, SECTION, "after", config);

  if (!config.dryRun) {
    await clickNextAndWait(
      form,
      config,
      '[id="txtemployerName"], [id="ddlIndustry"], input[name="empEmployerName"], app-select[name="industry"]',
      "Personal Information"
    );
  }
}

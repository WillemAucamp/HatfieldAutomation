import Fuse from "fuse.js";
import type { Frame, Locator, Page } from "playwright";
import type { ApplicantRecord, AppConfig, FieldStrategy, FieldWarning } from "./types.js";
import { matchSelectOption, type FormScope } from "./formUtils.js";
import { pickSelectOption } from "./selectMatch.js";
import { formatDateForForm, postalSearchNeedles, restorePostalCode, valuesMatch } from "./transforms.js";
import { createWarning } from "./logger.js";
import { randomDelay } from "./utils.js";

export interface FieldTarget {
  name: string;
  section: string;
  /** Primary label / accessible name to match */
  labels: string[];
  synonyms?: string[];
  role?: "textbox" | "combobox" | "radio" | "checkbox" | "spinbutton";
  type?: "text" | "select" | "radio" | "checkbox" | "postal" | "date";
  /** Address line used to build richer postal autocomplete search terms. */
  postalHint?: string;
  /** Province hint for postal autocomplete (e.g. Gauteng → Pretoria). */
  postalProvince?: string;
  /** Optional stable name/id hints (used after label strategies) */
  names?: string[];
  ids?: string[];
}

export interface FillContext {
  page: Page;
  form: Frame;
  config: AppConfig;
  applicant: ApplicantRecord;
  screenshotDir: string;
  warnings: FieldWarning[];
}

function byId(form: FormScope, id: string): Locator {
  return form.locator(`[id="${id}"]`);
}

function normalizeText(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\w\s]/g, "")
    .replace(/\s+/g, " ");
}

function allLabels(target: FieldTarget): string[] {
  return [...target.labels, ...(target.synonyms ?? [])];
}

async function findByLabel(form: FormScope, target: FieldTarget): Promise<Locator | null> {
  for (const label of allLabels(target)) {
    const normalized = normalizeText(label);
    const labels = form.locator("label");
    const count = await labels.count();

    for (let i = 0; i < count; i++) {
      const labelEl = labels.nth(i);
      if (!(await labelEl.isVisible().catch(() => false))) continue;
      const text = normalizeText((await labelEl.textContent()) ?? "");
      if (text.includes(normalized) || normalized.includes(text)) {
        const forAttr = await labelEl.getAttribute("for");
        if (forAttr) {
          const input = form.locator(`[id="${forAttr}"]`);
          if ((await input.count()) > 0) return input.first();
        }
        const nested = labelEl.locator("input, select, textarea");
        if ((await nested.count()) > 0) return nested.first();
      }
    }
  }
  return null;
}

async function findByRole(form: FormScope, target: FieldTarget): Promise<Locator | null> {
  const role = target.role ?? "textbox";
  for (const label of allLabels(target)) {
    try {
      const locator = form.getByRole(role, { name: new RegExp(label, "i") }).first();
      if ((await locator.count()) > 0 && (await locator.isVisible().catch(() => false))) {
        return locator;
      }
    } catch {
      // continue
    }
  }
  return null;
}

async function findByPlaceholder(form: FormScope, target: FieldTarget): Promise<Locator | null> {
  for (const label of allLabels(target)) {
    const locator = form.locator(
      `input[placeholder*="${label}" i], textarea[placeholder*="${label}" i]`
    );
    if ((await locator.count()) > 0) return locator.first();
  }
  return null;
}

async function findByFieldset(form: FormScope, target: FieldTarget): Promise<Locator | null> {
  for (const label of allLabels(target)) {
    const normalized = normalizeText(label);
    const fieldsets = form.locator("fieldset, [role='group'], section, div.form-group");
    const count = await fieldsets.count();

    for (let i = 0; i < count; i++) {
      const group = fieldsets.nth(i);
      const legend = group.locator("legend, h1, h2, h3, h4, h5, h6, label").first();
      const legendText = normalizeText((await legend.textContent().catch(() => "")) ?? "");
      const groupText = normalizeText((await group.textContent()) ?? "").slice(0, 200);

      if (legendText.includes(normalized) || groupText.startsWith(normalized)) {
        const input = group.locator("input, select, textarea").first();
        if ((await input.count()) > 0) return input;
      }
    }
  }
  return null;
}

async function collectVisibleLabels(form: FormScope): Promise<{ text: string; locator: Locator }[]> {
  const results: { text: string; locator: Locator }[] = [];
  const labels = form.locator("label");
  const count = await labels.count();

  for (let i = 0; i < count; i++) {
    const labelEl = labels.nth(i);
    const text = (await labelEl.textContent())?.trim() ?? "";
    if (text && (await labelEl.isVisible().catch(() => false))) {
      results.push({ text, locator: labelEl });
    }
  }
  return results;
}

async function findByFuzzy(form: FormScope, target: FieldTarget): Promise<Locator | null> {
  const visible = await collectVisibleLabels(form);
  const fuse = new Fuse(
    visible.map((v) => v.text),
    { threshold: 0.4, includeScore: true }
  );

  for (const term of allLabels(target)) {
    const matches = fuse.search(term);
    if (matches.length > 0) {
      const matchText = matches[0].item;
      const match = visible.find((v) => v.text === matchText);
      if (match) {
        const forAttr = await match.locator.getAttribute("for");
        if (forAttr) {
          const input = form.locator(`[id="${forAttr}"]`);
          if ((await input.count()) > 0) return input.first();
        }
        const nested = match.locator.locator("input, select, textarea");
        if ((await nested.count()) > 0) return nested.first();
      }
    }
  }
  return null;
}

async function findBySemanticHints(form: FormScope, target: FieldTarget): Promise<Locator | null> {
  const selector = await form.locator("body").evaluate(
    (body, packed: { source: string; ids: string[]; names: string[] }) => {
      const pick = new Function(`return (${packed.source})`)() as (
        root: HTMLElement,
        hints: { ids: string[]; names: string[] }
      ) => string;
      return pick(body as HTMLElement, { ids: packed.ids, names: packed.names });
    },
    {
      ids: target.ids ?? [],
      names: target.names ?? [],
      source: `function pick(body, hints) {
        var q = function (value) { return value.replace(/\\\\/g, "\\\\\\\\").replace(/"/g, '\\\\"'); };
        var chosen = null;
        for (var i = 0; i < hints.ids.length; i++) {
          var exact = body.querySelector('[id="' + q(hints.ids[i]) + '"]');
          if (exact) { chosen = exact; break; }
        }
        if (!chosen) {
          for (var n = 0; n < hints.names.length; n++) {
            var nodes = body.querySelectorAll('[name="' + q(hints.names[n]) + '"]');
            var visible = null;
            for (var k = 0; k < nodes.length; k++) {
              var box = nodes[k].getBoundingClientRect();
              if (box.width > 1 && box.height > 1) { visible = nodes[k]; break; }
            }
            if (visible || nodes[0]) { chosen = visible || nodes[0]; break; }
          }
        }
        if (!chosen && hints.ids.length) {
          for (var j = 0; j < hints.ids.length; j++) {
            var suffix = body.querySelector('[id$="_' + q(hints.ids[j]) + '"]');
            if (suffix) { chosen = suffix; break; }
          }
        }
        if (!chosen) return "";
        if (chosen.id) return '[id="' + q(chosen.id) + '"]';
        var name = chosen.getAttribute("name");
        return name ? '[name="' + q(name) + '"]' : "";
      }`,
    }
  );
  if (!selector) return null;
  return form.locator(selector).first();
}

export async function resolveField(
  form: FormScope,
  target: FieldTarget
): Promise<{ locator: Locator | null; strategy?: FieldStrategy }> {
  const hasSemantic = (target.ids?.length ?? 0) > 0 || (target.names?.length ?? 0) > 0;
  const strategies: { name: FieldStrategy; fn: () => Promise<Locator | null> }[] = [];

  // Stable name/id hints first when present — this form keeps every step in the DOM,
  // so walking all labels/roles on hidden steps is slow and noisy.
  if (hasSemantic) {
    // Role and label scans walk every control still in the DOM from earlier steps.
    strategies.push({ name: "semantic", fn: () => findBySemanticHints(form, target) });
  } else {
    strategies.push(
      { name: "role", fn: () => findByRole(form, target) },
      { name: "label", fn: () => findByLabel(form, target) },
      { name: "placeholder", fn: () => findByPlaceholder(form, target) },
      { name: "fieldset", fn: () => findByFieldset(form, target) },
      { name: "fuzzy", fn: () => findByFuzzy(form, target) },
      { name: "semantic", fn: () => findBySemanticHints(form, target) }
    );
  }

  for (const { name, fn } of strategies) {
    const locator = await fn();
    if (locator && (await locator.count()) > 0) {
      console.log(`  [fieldResolver] "${target.name}" found via ${name}`);
      return { locator, strategy: name };
    }
  }

  console.warn(`  [fieldResolver] "${target.name}" NOT FOUND (all strategies failed)`);
  return { locator: null };
}

async function readFieldValue(locator: Locator): Promise<string> {
  const tag = await locator.evaluate((el) => el.tagName.toLowerCase());
  const type = await locator.getAttribute("type");

  if (tag === "select") {
    return locator.evaluate((el) => (el as HTMLSelectElement).selectedOptions[0]?.text ?? "");
  }
  if (type === "radio" || type === "checkbox") {
    const checked = await locator.isChecked();
    return checked ? "checked" : "";
  }
  return locator.inputValue().catch(async () => (await locator.textContent()) ?? "");
}

async function verifyFill(
  locator: Locator,
  expected: string,
  fieldType: FieldTarget["type"]
): Promise<boolean> {
  const actual = await readFieldValue(locator);
  if (fieldType === "radio" || fieldType === "checkbox") {
    return actual === "checked";
  }
  if (fieldType === "date") {
    return valuesMatch(formatDateForForm(expected), actual) || valuesMatch(expected, actual);
  }
  return valuesMatch(expected, actual);
}

/** Playwright's scroll waits until layout stops moving. Seriti's form never does. */
async function scrollTo(locator: Locator): Promise<void> {
  await locator.evaluate((el) => {
    (el as HTMLElement).scrollIntoView({ block: "center", inline: "nearest" });
  });
}

/** Keystrokes without waiting for the element to be stable. Angucomplete listens for keyup. */
async function typeInto(locator: Locator, value: string): Promise<void> {
  await locator.evaluate((el, text) => {
    const input = el as HTMLInputElement;
    input.focus();
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    for (const key of text) {
      input.value += key;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true }));
    }
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}

async function fillTextInput(locator: Locator, value: string, _config: AppConfig): Promise<void> {
  // locator.fill waits until Angular stops moving. This form never does.
  await locator.evaluate((el, val) => {
    const input = el as HTMLInputElement;
    input.focus();
    input.value = val;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}

async function selectDropdownByText(
  form: FormScope,
  locator: Locator,
  value: string,
  config: AppConfig,
  fieldName: string,
  fallbackToFirst = false
): Promise<void> {
  const choiceClicked = await locator
    .evaluate((el, answer) => {
      const start = el as HTMLElement;
      const host =
        start.tagName.toLowerCase() === "app-choice"
          ? start
          : (start.closest("app-choice") as HTMLElement | null);
      if (!host) return false;
      const buttons = [...host.querySelectorAll("button")];
      const match = buttons.find((button) =>
        new RegExp(`^${answer}$`, "i").test((button.textContent || "").trim())
      );
      (match || buttons[buttons.length - 1])?.click();
      return true;
    }, value)
    .catch(() => false);
  if (choiceClicked) {
    console.log(`  [fieldResolver] Selected "${value}" for ${fieldName}`);
    return;
  }

  const customOpened = await locator
    .evaluate((el) => {
      const host = el as HTMLElement;
      const button = host.querySelector("button.ds-select-trigger") as HTMLElement | null;
      if (!button) return false;
      button.click();
      return true;
    })
    .catch(() => false);
  if (customOpened) {
    const deadline = Date.now() + 6000;
    const openedAt = Date.now();
    let texts: string[] = [];
    let retried = false;
    while (Date.now() < deadline && texts.length === 0) {
      const shouldClick = !retried && Date.now() - openedAt > 800;
      texts = await locator
        .evaluate((el, shouldClick) => {
          const button = el.querySelector("button.ds-select-trigger") as HTMLElement | null;
          const open = [...document.querySelectorAll("[role='option']")].filter((option) => {
            const rect = option.getBoundingClientRect();
            return rect.width > 1 && rect.height > 1;
          });
          if (open.length === 0 && shouldClick) button?.click();
          return open
            .map((option) => (option.textContent || "").replace(/\s+/g, " ").trim())
            .filter(Boolean);
        }, shouldClick)
        .catch(() => [] as string[]);
      if (shouldClick) retried = true;
      if (texts.length === 0) await new Promise((resolve) => setTimeout(resolve, 200));
    }
    const cheque = /cheque|current/i.test(value)
      ? texts.find((text) => /cheque|current/i.test(text))
      : undefined;
    const match = cheque
      ? { value: cheque, text: cheque }
      : pickSelectOption(
          texts.map((text) => ({ value: text, text })),
          value
        );
    const label = match?.text || (fallbackToFirst ? texts.find((text) => !/^none$/i.test(text)) : undefined);
    if (!label) {
      throw new Error(
        `No option matching "${value}" in ${fieldName}.${
          texts.length ? ` Available: ${texts.slice(0, 8).join(" | ")}.` : ""
        }`
      );
    }
    const option = form
      .locator("[role='option']")
      .filter({ visible: true, hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") })
      .first();
    const picked = ((await option.innerText().catch(() => value)) || value).replace(/\s+/g, " ").trim();
    await option.evaluate((el) => {
      const node = el as HTMLElement;
      for (const type of ["mousedown", "mouseup", "click"]) {
        node.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
      }
    });
    console.log(`  [fieldResolver] Selected "${picked}" for ${fieldName}`);
    return;
  }

  await locator.waitFor({ state: "visible", timeout: 15000 });
  const tag = await locator.evaluate((el) => el.tagName.toLowerCase());

  if (tag === "select") {
    const match = await matchSelectOption(locator, value, { fieldName, fallbackToFirst });
    await locator.selectOption({ value: match.value });
    await locator.evaluate((el) => {
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
    console.log(`  [fieldResolver] Selected "${match.text}" for ${fieldName}`);
  } else {
    await locator.click();
    const option = form.getByRole("option", { name: new RegExp(`^${value}$`, "i") }).first();
    if (await option.isVisible({ timeout: 1500 }).catch(() => false)) {
      await option.click();
    } else {
      const listed = form.getByText(new RegExp(`^${value}$`, "i")).first();
      if (await listed.isVisible({ timeout: 1500 }).catch(() => false)) {
        await listed.click();
      } else {
        throw new Error(`No option matching "${value}" in ${fieldName}.`);
      }
    }
  }
}

async function selectDropdownByIndex(
  locator: Locator,
  index: number,
  config: AppConfig
): Promise<string> {
  await locator.waitFor({ state: "visible", timeout: 15000 });
  const tag = await locator.evaluate((el) => el.tagName.toLowerCase());
  if (tag === "select") {
    const text = await locator.evaluate((el, idx) => {
      const select = el as HTMLSelectElement;
      if (!select.options[idx]) return "";
      select.selectedIndex = idx;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      select.dispatchEvent(new Event("input", { bubbles: true }));
      return select.selectedOptions[0]?.text ?? "";
    }, index);
    console.log(`  [fieldResolver] Selected dropdown index ${index}: "${text}"`);
    await randomDelay(config);
    return text;
  }
  await locator.click();
  await randomDelay(config);
  const options = locator.page().getByRole("option");
  const option = options.nth(index);
  const text = (await option.textContent()) ?? "";
  await option.click();
  console.log(`  [fieldResolver] Selected dropdown index ${index}: "${text}"`);
  await randomDelay(config);
  return text;
}

async function selectRadioInGroup(
  form: FormScope,
  groupLabel: string,
  optionText: string,
  config: AppConfig
): Promise<void> {
  const groupPattern = new RegExp(groupLabel, "i");
  const optionPattern = new RegExp(`^${optionText}$`, "i");

  const byRole = form.getByRole("radio", { name: optionPattern });
  if ((await byRole.count()) > 0) {
    await byRole.first().check({ force: true });
    await randomDelay(config);
    return;
  }

  const labels = form.locator("label");
  const count = await labels.count();
  for (let i = 0; i < count; i++) {
    const label = labels.nth(i);
    const text = (await label.textContent()) ?? "";
    if (optionPattern.test(text.trim())) {
      const forAttr = await label.getAttribute("for");
      if (forAttr) {
        await form.locator(`[id="${forAttr}"]`).check({ force: true });
        await randomDelay(config);
        return;
      }
      await label.click();
      await randomDelay(config);
      return;
    }
  }

  const group = form.locator("fieldset, div").filter({ hasText: groupPattern });
  const radio = group.getByText(optionPattern).first();
  await radio.click();
  await randomDelay(config);
}

async function resolveDateLocator(
  form: FormScope,
  target: FieldTarget,
  fallback: Locator
): Promise<Locator> {
  if (await fallback.isVisible().catch(() => false)) return fallback;

  for (const label of target.labels) {
    const byPlaceholder = form
      .locator(`[data-placeholder="${label}" i] input, input[placeholder="${label}" i]`)
      .filter({ visible: true })
      .first();
    if (await byPlaceholder.isVisible().catch(() => false)) return byPlaceholder;
  }

  const modernDate = form.locator('input[placeholder="DD MMM YYYY"]').filter({ visible: true }).first();
  if (await modernDate.isVisible().catch(() => false)) return modernDate;

  const idHint = target.ids?.[0];
  if (idHint) {
    const inputById = form.locator(`input[id*="${idHint}"]`).filter({ visible: true });
    if ((await inputById.count()) > 0) return inputById.first();
    const anyById = form.locator(`[id*="${idHint}"]`).filter({ visible: true });
    if ((await anyById.count()) > 0) return anyById.first();
  }
  return fallback;
}

async function readDateValue(locator: Locator): Promise<string> {
  return (await locator.inputValue().catch(() => "")).trim();
}

async function fillDateInput(locator: Locator, value: string, config: AppConfig): Promise<void> {
  const formatted = formatDateForForm(value);
  await locator.waitFor({ state: "visible", timeout: 15000 });
  await scrollTo(locator);

  const typeDate = async (): Promise<string> => {
    await typeInto(locator, formatted);
    await locator.evaluate((el) => {
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      el.dispatchEvent(new Event("blur", { bubbles: true }));
    });
    await randomDelay(config);
    return readDateValue(locator);
  };

  let finalValue = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    finalValue = await typeDate();
    if (finalValue) break;
    await fillTextInput(locator, formatted, config);
    finalValue = await readDateValue(locator);
    if (finalValue) break;
    await randomDelay(config);
  }

  if (!finalValue) {
    throw new Error(`Date field did not accept "${formatted}" (from "${value}")`);
  }
  console.log(`  [fieldResolver] Set date to "${finalValue}"`);
}

async function fillPostalCode(
  form: FormScope,
  locator: Locator,
  value: string,
  config: AppConfig,
  addressHint = "",
  provinceHint = ""
): Promise<void> {
  let target = locator;
  const box = await locator.boundingBox().catch(() => null);
  if (!box || box.width < 8) {
    const search = form.locator('input[placeholder="Type here to start search"]').filter({ visible: true }).first();
    if (await search.isVisible().catch(() => false)) target = search;
  }
  await target.waitFor({ state: "visible", timeout: 15000 });
  await scrollTo(target);

  const expectedCode = restorePostalCode(value);
  const needles = postalSearchNeedles(value, addressHint, provinceHint);
  const codeDigits = expectedCode.replace(/\D/g, "");

  for (const needle of needles) {
    await typeInto(target, needle);
    await randomDelay(config);

    const legacyRow = form
      .locator(".angucomplete-holder")
      .filter({ has: target })
      .locator(".angucomplete-row")
      .first();
    const listId = await target.getAttribute("aria-controls").catch(() => "");
    const modernRow = listId
      ? form.locator(`[id="${listId}"] li, [id="${listId}"] [role="option"]`).first()
      : form.locator('[id^="ac-list"] li').first();
    const row = (await legacyRow.count().catch(() => 0)) > 0 ? legacyRow : modernRow;
    try {
      await row.waitFor({ state: "attached", timeout: 2500 });
      await row.evaluate((el) => {
        const node = el as HTMLElement;
        for (const type of ["mousedown", "mouseup", "click"]) {
          node.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
        }
      });
      await randomDelay(config);
      const raw = (await target.inputValue().catch(() => "")).trim();
      const selected = raw.replace(/\D/g, "");
      const codeNeedle = needle === expectedCode || needle.startsWith(`${expectedCode} `);
      // Typing the code alone leaves it in the box. A real pick adds the suburb.
      if (raw.replace(/\s/g, "") === codeDigits) {
        console.log(`  [fieldResolver] Postal "${needle}" stayed as the bare code — trying next term`);
        continue;
      }
      if (selected.length >= 4 && (selected.includes(codeDigits) || !codeNeedle)) {
        if (!selected.includes(codeDigits) && !codeNeedle) {
          console.log(
            `  [fieldResolver] Picked postal ${selected} via place search "${needle}" (sheet had ${expectedCode})`
          );
        } else {
          console.log(`  [fieldResolver] Picked postal autocomplete for "${needle}"`);
        }
        return;
      }
      console.log(
        `  [fieldResolver] Postal autocomplete for "${needle}" did not lock code ${expectedCode} (got "${selected}") — trying next term`
      );
    } catch {
      // Try the next search term.
    }
  }

  throw new Error(`No postal autocomplete match for ${needles.join(" / ")}`);
}

export async function fillField(
  ctx: FillContext,
  target: FieldTarget,
  value: string,
  options?: { selectByIndex?: number; skipVerify?: boolean; fallbackToFirst?: boolean }
): Promise<boolean> {
  const { page, form, config, screenshotDir, warnings } = ctx;
  const { locator, strategy } = await resolveField(form, target);

  if (!locator) {
    const screenshotPath = config.screenshots
      ? `${screenshotDir}/missing-${target.name.replace(/\s+/g, "-")}.png`
      : "";
    if (screenshotPath) {
      await page.screenshot({ path: screenshotPath }).catch(() => undefined);
    }
    const warning = createWarning(
      target.name,
      target.section,
      `Field not found after all lookup strategies`,
      screenshotPath
    );
    warnings.push(warning);

    if (config.strictMode) {
      throw new Error(`Strict mode: could not find field "${target.name}" in ${target.section}`);
    }
    return false;
  }

  const fieldType = target.type ?? "text";
  let activeLocator = locator;

  try {
    switch (fieldType) {
      case "select":
        if (options?.selectByIndex !== undefined) {
          const selectedText = await selectDropdownByIndex(locator, options.selectByIndex, config);
          if (!options.skipVerify && selectedText) {
            console.log(`  [verify] "${target.name}" => "${selectedText}" (index ${options.selectByIndex})`);
          }
        } else {
          await selectDropdownByText(
            form,
            locator,
            value,
            config,
            target.name,
            options?.fallbackToFirst === true
          );
        }
        break;
      case "radio":
        await selectRadioInGroup(form, target.labels[0], value, config);
        break;
      case "checkbox":
        if (value.toLowerCase() === "yes" || value.toLowerCase() === "true") {
          await locator.check();
        } else {
          await locator.uncheck().catch(() => locator.click());
        }
        break;
      case "postal":
        await fillPostalCode(form, locator, value, config, target.postalHint, target.postalProvince);
        break;
      case "date": {
        activeLocator = await resolveDateLocator(form, target, locator);
        await fillDateInput(activeLocator, value, config);
        break;
      }
      default:
        await fillTextInput(locator, value, config);
    }

    const shouldVerify =
      !options?.skipVerify && fieldType !== "radio" && (config.verifyFills || config.strictMode);
    if (shouldVerify) {
      const verified = await verifyFill(activeLocator, value, fieldType);
      if (!verified) {
        const actual = await readFieldValue(activeLocator);
        const msg = `Read-back mismatch for "${target.name}": expected "${value}", got "${actual}" (strategy: ${strategy})`;
        console.warn(`  [verify] ${msg}`);
        warnings.push(createWarning(target.name, target.section, msg));

        if (config.strictMode) {
          throw new Error(msg);
        }
        return false;
      }
      console.log(`  [verify] "${target.name}" OK`);
    }

    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    warnings.push(createWarning(target.name, target.section, msg));
    if (config.strictMode || fieldType === "postal" || fieldType === "select" || fieldType === "date") throw err;
    return false;
  }
}

/** Fill all radio buttons under a section heading with the same answer */
export async function fillRadioGroupSection(
  ctx: FillContext,
  sectionHeading: string,
  answer: "Yes" | "No",
  fieldPrefix: string
): Promise<void> {
  const { form, config } = ctx;
  const heading = form.getByText(new RegExp(sectionHeading, "i")).first();
  const container = heading.locator("xpath=ancestor::fieldset[1] | ancestor::section[1] | ancestor::div[contains(@class,'section')][1]").first();

  let scope = container;
  if ((await container.count()) === 0) {
    scope = form.locator("body");
  }

  const radios = scope.getByRole("radio", { name: new RegExp(`^${answer}$`, "i") });
  const count = await radios.count();
  console.log(`  [fieldResolver] Filling ${count} "${answer}" radios under "${sectionHeading}"`);

  for (let i = 0; i < count; i++) {
    await radios.nth(i).check({ force: true });
  }
}

export async function fillFieldByRoleName(
  ctx: FillContext,
  target: Omit<FieldTarget, "labels"> & { name: string; section: string },
  role: "textbox" | "combobox" | "spinbutton",
  accessibleName: string | RegExp,
  value: string,
  fieldType: FieldTarget["type"] = "text"
): Promise<boolean> {
  const fullTarget: FieldTarget = {
    ...target,
    labels: [typeof accessibleName === "string" ? accessibleName : accessibleName.source],
    role,
    type: fieldType,
  };
  return fillField(ctx, fullTarget, value);
}

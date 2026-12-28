import assert from "node:assert/strict";
import { test } from "node:test";
import { canHoldEmail, type FieldInfo, isEmailField } from "../src/email-field.ts";
import { addressesFor, siteLabel } from "../src/site.ts";
import { visibleBox } from "../src/visible-box.ts";

const field = (info: Partial<FieldInfo>): FieldInfo => ({
  type: "text",
  autocomplete: "",
  hints: [],
  editable: true,
  ...info,
});

test("email fields are recognised", () => {
  for (const info of [
    { type: "email" },
    { autocomplete: "section-a shipping email" },
    { hints: ["user_email"] },
    { hints: ["f1", "Your E-Mail address"] },
    { hints: ["Email or username"] },
  ]) {
    assert.equal(isEmailField(field(info)), true, JSON.stringify(info));
  }
});

test("other fields are left alone", () => {
  for (const info of [
    {},
    { hints: ["first name"] },
    { hints: ["Search emails"] },
    { type: "password", hints: ["email password"] },
    { type: "checkbox", hints: ["email me offers"] },
    { type: "email", editable: false },
  ]) {
    assert.equal(isEmailField(field(info)), false, JSON.stringify(info));
  }
});

test("a page's label is its domain", () => {
  assert.equal(siteLabel("https://www.shop.example/a?b=c"), "shop.example");
  assert.equal(siteLabel("https://login.shop.example"), "login.shop.example");
  for (const url of [undefined, "about:blank", "nonsense", "https://"]) assert.equal(siteLabel(url), "");
});

test("a site's addresses are its active ones, exact matches first", () => {
  const address = (label: string, active = true) => ({ label, active });
  const exact = address("shop.example");
  const parent = address("WWW.Example");
  const related = address("login.shop.example");
  const others = [address("shop.example", false), address("myshop.example"), address(""), address("example"), address("Shop")];
  assert.deepEqual(addressesFor("shop.example", [related, ...others, exact]), [exact, related]);
  assert.deepEqual(addressesFor("login.shop.example", [exact, ...others]), [exact]);
  assert.deepEqual(addressesFor("shop.example", [parent]), []);
  assert.deepEqual(addressesFor("", [exact]), []);
});

test("the button follows the box a site draws, not an input sticking out of it", () => {
  const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
  // Measured on agoda.com, where the border belongs to the third element.
  const input = box(32, 436, 484, 470);
  const label = box(32, 421, 468, 469);
  assert.equal(visibleBox(input, [box(32, 420, 452, 467), box(32, 421, 452, 469), label, box(32, 409, 468, 469)]), label);

  assert.equal(visibleBox(input, [box(20, 400, 500, 480), label]), input, "a normal field");
  assert.equal(visibleBox(input, [box(0, 0, 0, 0), box(32, 436, 60, 470)]), input, "unrelated small elements");
});

test("on request, an address can go in any text field but not in others", () => {
  const field = (type: string, editable = true) => canHoldEmail({ type, editable, autocomplete: "", hints: [] });
  assert.ok(field("text") && field("email"));
  assert.ok(!field("password") && !field("number") && !field("text", false));
});

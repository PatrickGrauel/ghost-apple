import { canHoldEmail, describeField, isEmailField } from "./email-field.ts";
import { failureText } from "./failure-text.ts";
import iconSource from "./icon.svg";
import type { Address } from "./icloud/client.ts";
import { type Failure, type FillRequest, send } from "./messages.ts";
import { type Box, visibleBox } from "./visible-box.ts";

/*
 * Runs on every website, so it does as little as possible: it looks at a field
 * when the user enters it, and asks the background script whether they already
 * have an address for this site. The page itself never learns the answer.
 */

let field: HTMLInputElement | undefined;
let busy = false;

// A closed shadow root keeps the page from reading or restyling the button.
// Styles are set from script because a page's security policy can block <style>.
const host = document.createElement("div");
host.popover = "manual";
host.style.cssText =
  "all: initial !important; position: fixed !important; inset: auto !important; margin: 0 !important; z-index: 2147483647 !important;";
const bar = document.createElement("div");
bar.style.cssText = "all: initial; display: flex; align-items: center; gap: 4px; width: max-content; max-width: 340px; color-scheme: light dark;";
host.attachShadow({ mode: "closed" }).append(bar);

const PART_STYLE = `
  all: initial; box-sizing: border-box; padding: 4px 9px; color-scheme: light dark;
  color: light-dark(#0b57c2, #8fc1ff); background: light-dark(#eef4fe, #26303f);
  border: 1px solid light-dark(#c9dcf8, #3d5272); border-radius: 7px;
  font: 500 12px/1.35 system-ui, sans-serif;`;

// Inlined rather than linked: a linked file would let any website detect Ghost Apple.
const icon = new DOMParser().parseFromString(iconSource, "image/svg+xml").documentElement;
const ICON = Symbol("icon");
const ICON_STYLE = "all: initial; display: block; width: 24px; height: 24px; border-radius: 6px;";

interface Part {
  text: string | typeof ICON;
  tooltip?: string;
  /** Makes this part a button. */
  run?: () => void;
}

function show(...parts: Part[]): void {
  if (!field?.isConnected) return hide();
  bar.replaceChildren(
    ...parts.map(({ text, tooltip, run }) => {
      const element = document.createElement(run ? "button" : "span");
      if (text === ICON) {
        element.style.cssText = ICON_STYLE;
        const picture = document.importNode(icon, true);
        picture.setAttribute("aria-hidden", "true");
        element.append(picture);
        if (!run) element.animate({ opacity: [1, 0.35, 1] }, { duration: 1200, iterations: Infinity });
      } else {
        element.style.cssText = PART_STYLE;
        element.textContent = text;
      }
      if (tooltip) {
        element.title = tooltip;
        element.setAttribute("aria-label", tooltip);
      }
      if (run) {
        element.style.cursor = "pointer";
        element.style.flex = "none";
        // Only a real click by the user may fill in or create an address.
        element.addEventListener("click", (event) => event.isTrusted && run());
      }
      return element;
    }),
  );
  // Everything outside an open modal dialog is unclickable, so go inside it.
  const parent = field.closest("dialog[open]") ?? document.documentElement;
  if (host.parentElement !== parent) parent.append(host);
  if (!host.matches(":popover-open")) host.showPopover();
  place();
}

function hide(): void {
  field = undefined;
  host.remove();
}

/** Inside the field's right edge if there is room, otherwise just above the field. */
function place(): void {
  if (!field) return;
  if (!field.isConnected) return hide();
  const around: Box[] = [];
  for (let element = field.parentElement; element && around.length < 5; element = element.parentElement) {
    around.push(element.getBoundingClientRect());
  }
  const box = visibleBox(field.getBoundingClientRect(), around);
  const boxHeight = box.bottom - box.top;
  const { width, height } = bar.getBoundingClientRect();
  const fits = width < (box.right - box.left) * 0.55 && height < boxHeight;
  const above = box.top >= height + 4 ? box.top - height - 4 : box.bottom + 4;
  const top = fits ? box.top + (boxHeight - height) / 2 : above;
  const left = Math.max(4, box.right - width - (fits ? 6 : 0));
  host.style.setProperty("top", `${top}px`, "important");
  host.style.setProperty("left", `${left}px`, "important");
}

/** How long to wait for the lookup before offering to create an address anyway. */
const LOOKUP_PATIENCE_MS = 700;

async function offer(target: EventTarget | undefined): Promise<void> {
  if (busy || target === field || !(target instanceof HTMLInputElement)) return;
  if (target.value || !isEmailField(describeField(target))) return;
  field = target;
  const stillWanted = () => field === target && !busy && !target.value;
  const offerNew = () => stillWanted() && show({ text: ICON, tooltip: "Create a decoy", run: () => void create(false) });

  const timer = setTimeout(offerNew, LOOKUP_PATIENCE_MS);
  // A failure, such as being signed out, only matters once they want an address.
  const reply = await send("lookup", {}).catch(() => undefined);
  clearTimeout(timer);
  const existing = reply?.ok ? reply.value : undefined;
  if (!existing) offerNew();
  else if (stillWanted()) offerExisting(existing);
}

/** The icon always means "give me my decoy", so it never creates a second one. */
function offerExisting(address: Address): void {
  show(
    { text: ICON, tooltip: `Use your decoy ${address.email} (${address.label})`, run: () => use(address, "Filled in") },
    { text: "+", tooltip: "Create another decoy for this site", run: () => void create(true) },
  );
}

function use(address: Address, message: string): void {
  const target = field;
  if (!target) return;
  fill(target, address.email);
  show({ text: message });
  setTimeout(() => {
    if (!busy && field === target) hide();
  }, 2500);
}

async function create(another: boolean): Promise<void> {
  if (!field || busy) return;
  busy = true;
  show({ text: ICON, tooltip: "One moment…" });
  const reply = await send("create", { another }).catch(() => undefined);
  busy = false;
  if (!reply) return show({ text: "Ghost Apple was updated. Reload this page." });
  if (!reply.ok) return showFailure(reply.error, another);
  use(reply.value.address, reply.value.existed ? "Filled in your existing decoy" : "Saved to your Apple account");
}

function showFailure(error: Failure, another: boolean): void {
  if (error.kind === "signed-out") {
    show({ text: "Signed out of iCloud." }, { text: "Open iCloud", run: () => void send("openICloud", {}) });
  } else {
    show({ text: failureText(error) }, { text: "Try again", run: () => void create(another) });
  }
}

/** Sets the value the way typing does, so that pages built with React and similar notice it. */
function fill(input: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

/** The focused element, also inside a page's own web components. */
function focused(): Element | null {
  let element = document.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  return element;
}

// From the menu item or the shortcut. Web pages cannot send these messages.
chrome.runtime.onMessage.addListener((request: FillRequest, _sender, sendResponse) => {
  if (request.type !== "fill" || !(request.thisFrame || document.hasFocus())) return;
  const target = focused();
  if (!(target instanceof HTMLInputElement) || !canHoldEmail(describeField(target))) return;
  sendResponse(true);
  if (busy) return;
  field = target;
  void create(false);
});

// composedPath also finds fields inside a page's own web components.
const innermost = (event: Event) => event.composedPath()[0];

document.addEventListener("focusin", (event) => void offer(innermost(event)));
document.addEventListener("click", (event) => void offer(innermost(event)));
document.addEventListener("focusout", () => {
  if (!busy) hide();
});
document.addEventListener("input", (event) => {
  // Real typing means the user has their own address in mind.
  if (event.isTrusted && !busy) hide();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !busy) hide();
});
// Pressing a button must not take the focus away from the field.
bar.addEventListener("mousedown", (event) => event.preventDefault());
addEventListener("scroll", place, { capture: true, passive: true });
addEventListener("resize", place);
// Coming back from signing in to iCloud: offer again in the field they were in.
addEventListener("focus", () => void offer(document.activeElement ?? undefined));
// On a slow page the user may already be in a field before this script starts.
void offer(document.activeElement ?? undefined);

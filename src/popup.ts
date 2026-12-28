import type { Snapshot } from "./address-cache.ts";
import { failureText } from "./failure-text.ts";
import { type Address, HOST_PERMISSION, SIGN_IN_URL } from "./icloud/client.ts";
import { type Failure, send } from "./messages.ts";
import { addressesFor, siteLabel } from "./site.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const notice = $("notice");
const noticeText = $("notice-text");
const noticeAction = $<HTMLButtonElement>("notice-action");
const main = $("main");
const label = $<HTMLInputElement>("label");
const suggest = $<HTMLButtonElement>("suggest");
const confirm = $("confirm");
const suggestion = $("suggestion");
const reserve = $<HTMLButtonElement>("reserve");
const search = $<HTMLInputElement>("search");
const rowTemplate = $<HTMLTemplateElement>("row");

let addresses: Address[] = [];
let site = "";

interface Action {
  text: string;
  run: () => unknown;
}

const openICloud: Action = {
  text: "Open iCloud",
  run: async () => {
    await chrome.tabs.create({ url: SIGN_IN_URL });
    window.close();
  },
};
const tryAgain: Action = { text: "Try again", run: load };
/** Must match content_scripts in the manifest. */
const ALL_SITES = "https://*/*";
const allow = (origin: string): Action => ({
  text: "Allow access",
  run: async () => {
    if (await chrome.permissions.request({ origins: [origin] })) await load();
  },
});

function describe(error: Failure): [string, Action] {
  const actions: Partial<Record<Failure["kind"], Action>> = {
    "signed-out": openICloud,
    "no-icloud-plus": openICloud,
    "no-permission": allow(HOST_PERMISSION),
  };
  return [failureText(error), actions[error.kind] ?? tryAgain];
}

function showNotice(text: string, action?: Action): void {
  notice.hidden = false;
  noticeText.textContent = text;
  noticeAction.hidden = !action;
  noticeAction.textContent = action?.text ?? "";
  noticeAction.onclick = action ? () => void action.run() : null;
}

async function load(): Promise<void> {
  const [known] = await Promise.all([send("peek", {}), findSite()]);
  const remembered = known.ok ? known.value : undefined;
  if (remembered) {
    showList(remembered);
  } else {
    main.hidden = true;
    showNotice("Checking iCloud…");
  }

  const before = addresses;
  const reply = await send("load", {});
  if (!reply.ok) {
    // Without a connection the remembered list is still useful. Signed out, it is not.
    if (reply.error.kind === "signed-out") main.hidden = true;
    showNotice(...describe(reply.error));
    if (main.hidden) noticeAction.focus();
    return;
  }
  // If an address was created meanwhile, what is on screen is newer.
  if (!remembered || addresses === before) showList(reply.value);
  await checkSiteAccess();
}

function showList({ session, addresses: list }: Snapshot): void {
  const first = main.hidden;
  $("session").textContent =
    session.staysSignedIn === false
      ? "iCloud may sign you out when you quit. To prevent it, tick “Keep me signed in” next time you sign in."
      : "";
  if (first) notice.hidden = true;
  main.hidden = false;
  // Redrawing would take the focus away, so only do it if something changed.
  if (!first && JSON.stringify(list) === JSON.stringify(addresses)) return;

  const focusLost = first || $("here").contains(document.activeElement);
  addresses = list;
  renderAddresses();
  // With a decoy for this site, Enter copies it. Otherwise, Enter makes one.
  if (focusLost) (document.querySelector<HTMLElement>("#here .copy") ?? label).focus();
}

/** Browsers do not grant new website access when an add-on is updated. */
async function checkSiteAccess(): Promise<void> {
  if (!(await chrome.permissions.contains({ origins: [ALL_SITES] }))) {
    showNotice("Ghost Apple can't show its button in email fields yet.", allow(ALL_SITES));
  }
}

function renderAddresses(): void {
  const here = addressesFor(site, addresses);
  $("title").textContent = site || "Ghost Apple";
  $("subtitle").textContent = !site
    ? ""
    : here.length === 0
      ? "No decoy for this site yet"
      : `${here.length} ${here.length === 1 ? "decoy" : "decoys"} for this site`;
  $("here").replaceChildren(...here.map(row));

  // This site's decoys are already shown above, so only a search repeats them.
  const query = search.value.trim().toLowerCase();
  const shown = query
    ? addresses.filter(({ label, email }) => `${label}\n${email}`.toLowerCase().includes(query))
    : addresses.filter((address) => !here.includes(address));
  $("addresses").replaceChildren(...shown.map(row));
  $("empty").hidden = !query || shown.length > 0;
  $("others").hidden = addresses.length === 0;
  search.placeholder = `Search ${addresses.length} ${addresses.length === 1 ? "address" : "addresses"}`;
  search.setAttribute("aria-label", search.placeholder);
}

function row(address: Address): Node {
  const item = rowTemplate.content.cloneNode(true) as DocumentFragment;
  const find = <T extends HTMLElement>(selector: string) => item.querySelector<T>(selector)!;
  const name = address.label || "No label";
  const initial = find(".initial");
  initial.textContent = address.label ? [...address.label][0]!.toUpperCase() : "?";
  initial.style.setProperty("--hue", String(hue(name)));
  find("strong").textContent = address.active ? name : `${name} (inactive)`;
  find(".text span").textContent = address.email;
  find(".text").title = `${name}\n${address.email}`;
  find("li").classList.toggle("inactive", !address.active);

  const copyButton = find<HTMLButtonElement>(".copy");
  copyButton.title = "Copy";
  copyButton.setAttribute("aria-label", `Copy ${address.email}`);
  copyButton.addEventListener("click", async () => {
    await navigator.clipboard.writeText(address.email);
    copyButton.classList.add("done");
    copyButton.setAttribute("aria-label", "Copied");
    setTimeout(() => {
      copyButton.classList.remove("done");
      copyButton.setAttribute("aria-label", `Copy ${address.email}`);
    }, 1500);
  });
  return item;
}

/** A steady colour per label, so that sites are easy to tell apart. */
function hue(text: string): number {
  let hash = 0;
  for (const character of text) hash = (hash * 31 + character.codePointAt(0)!) % 360;
  return hash;
}

async function copyFromNotice(email: string): Promise<void> {
  await navigator.clipboard.writeText(email);
  noticeAction.textContent = "Copied";
}

/** Runs one request with the form locked, so that a double click cannot create two addresses. */
async function whileBusy(work: () => Promise<void>): Promise<void> {
  const controls = [label, suggest, reserve];
  for (const control of controls) control.disabled = true;
  notice.hidden = true;
  try {
    await work();
  } finally {
    for (const control of controls) control.disabled = false;
  }
}

$("create").addEventListener("submit", async (event) => {
  event.preventDefault();
  await whileBusy(async () => {
    const reply = await send("suggest", {});
    if (!reply.ok) return showNotice(...describe(reply.error));
    suggestion.textContent = reply.value;
    confirm.hidden = false;
    suggest.textContent = "Another";
  });
  if (!confirm.hidden) reserve.focus();
});

search.addEventListener("input", renderAddresses);

reserve.addEventListener("click", async () => {
  if (!label.reportValidity()) return;
  await whileBusy(async () => {
    const reply = await send("reserve", { email: suggestion.textContent, label: label.value.trim() });
    if (!reply.ok) return showNotice(...describe(reply.error));
    addresses = [reply.value, ...addresses];
    renderAddresses();
    confirm.hidden = true;
    suggest.textContent = "New decoy";
    const { email } = reply.value;
    showNotice(`Created ${email}`, { text: "Copy", run: () => copyFromNotice(email) });
    noticeAction.focus();
  });
});

async function findSite(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  site = siteLabel(tab?.url);
  label.value ||= site;
}

void load();

import { AddressCache, type Store } from "./address-cache.ts";
import { type Address, HOST_PERMISSION, ICloudClient, ICloudError, originRule, SIGN_IN_URL } from "./icloud/client.ts";
import type { Request, Response } from "./messages.ts";
import { addressesFor, siteLabel } from "./site.ts";

const icloud = new ICloudClient();

// Session storage is held in memory and emptied when the browser quits, so the
// addresses are never written to disk.
// Without the storage permission, which an update may not have yet, a variable
// does the job until the browser suspends this script.
const KEY = "addresses";
type Entry = Awaited<ReturnType<Store["get"]>>;
let entryInMemory: Entry;
const store: Store = chrome.storage?.session
  ? {
      get: async () => (await chrome.storage.session.get<Record<string, Entry>>(KEY))[KEY],
      set: (entry) => chrome.storage.session.set({ [KEY]: entry }),
      clear: () => chrome.storage.session.remove(KEY),
    }
  : {
      get: async () => entryInMemory,
      set: async (entry) => void (entryInMemory = entry),
      clear: async () => void (entryInMemory = undefined),
    };
const cache = new AddressCache(async () => ({ session: await icloud.connect(), addresses: await icloud.list() }), store);

async function reserve(email: string, label: string): Promise<Address> {
  const address = await icloud.reserve(email, label);
  await cache.add(address);
  return address;
}

// Fetch the list once when the browser starts, so that the first use is quick too.
chrome.runtime.onStartup.addListener(() => void respond({ type: "load" }, ""));

// iCloud calls run here rather than in the popup, so that closing the popup
// cannot interrupt the creation of an address.
chrome.runtime.onMessage.addListener((request: Request, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return;
  // Scripts in web pages may only do what the button in a field needs. In
  // particular, they never get the list, only the address for their own site.
  const fromPopup = sender.url?.startsWith(chrome.runtime.getURL("")) ?? false;
  if (!fromPopup && !["lookup", "create", "openICloud"].includes(request.type)) return;

  void respond(request, siteLabel(sender.tab?.url ?? sender.url)).then(sendResponse);
  return true;
});

async function respond(request: Request, site: string): Promise<Response<unknown>> {
  try {
    if (request.type === "openICloud") {
      await chrome.tabs.create({ url: SIGN_IN_URL });
      return { ok: true, value: undefined };
    }
    if (request.type === "peek") return { ok: true, value: await cache.peek() };
    // The user can withdraw this at any time in the browser's add-on settings.
    if (!(await chrome.permissions.contains({ origins: [HOST_PERMISSION] }))) {
      return { ok: false, error: { kind: "no-permission" } };
    }
    await installOriginRule();
    return { ok: true, value: await handle(request, site) };
  } catch (error) {
    if (error instanceof ICloudError) {
      // Do not keep showing the addresses of an account that is no longer signed in.
      if (error.kind === "signed-out") await cache.clear();
      return { ok: false, error: { kind: error.kind, detail: error.detail } };
    }
    return { ok: false, error: { kind: "internal" } };
  }
}

async function handle(request: Exclude<Request, { type: "openICloud" | "peek" }>, site: string): Promise<unknown> {
  switch (request.type) {
    case "load":
      return cache.refresh();
    case "suggest":
      return icloud.suggest();
    case "reserve":
      return reserve(request.email, request.label);
    case "lookup":
      return addressesFor(site, (await cache.get()).addresses)[0];
    case "create": {
      const existing = request.another ? undefined : addressesFor(site, (await cache.get()).addresses)[0];
      if (existing) return { address: existing, existed: true };
      return { address: await reserve(await icloud.suggest(), site), existed: false };
    }
  }
}

/** Session rules disappear when the browser quits, so set the rule before each use. */
async function installOriginRule(): Promise<void> {
  const rule = originRule(new URL(chrome.runtime.getURL("")).hostname);
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [rule.id], addRules: [rule] });
}

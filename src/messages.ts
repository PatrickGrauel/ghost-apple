import type { Snapshot } from "./address-cache.ts";
import type { Address, ICloudErrorKind } from "./icloud/client.ts";

/** What the popup, the welcome page and web pages can ask the background script to do, and what it gets back. */
export interface Requests {
  /** The list as last seen, without contacting iCloud. */
  peek: { params: object; result: Snapshot | undefined };
  /** The list as it is now. */
  load: { params: object; result: Snapshot };
  suggest: { params: object; result: string };
  reserve: { params: { email: string; label: string }; result: Address };
  relabel: { params: { id: string; label: string }; result: undefined };
  setActive: { params: { id: string; active: boolean }; result: undefined };
  /** The address already made for the site of the tab that asks, if any. */
  lookup: { params: object; result: Address | undefined };
  /**
   * Creates an address labelled with the site of the tab that asks. Unless
   * "another" is set, it returns the site's existing address if there is one.
   */
  create: { params: { another: boolean }; result: { address: Address; existed: boolean } };
  openICloud: { params: object; result: undefined };
}

export type Request = { [T in keyof Requests]: { type: T } & Requests[T]["params"] }[keyof Requests];

export interface Failure {
  kind: ICloudErrorKind | "no-permission" | "internal";
  detail?: string | undefined;
}

export type Response<T> = { ok: true; value: T } | { ok: false; error: Failure };

/** Sent to web pages when the user picks the menu item or presses the shortcut. */
export interface FillRequest {
  type: "fill";
  /** Set if the page or frame is known. Otherwise only the one with the focus should react. */
  thisFrame: boolean;
}

export async function send<T extends keyof Requests>(
  type: T,
  params: Requests[T]["params"],
): Promise<Response<Requests[T]["result"]>> {
  return chrome.runtime.sendMessage({ type, ...params });
}

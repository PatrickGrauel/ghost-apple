import type { Snapshot } from "./address-cache.ts";
import type { Address, ICloudErrorKind } from "./icloud/client.ts";

/** What the popup can ask the background script to do, and what it gets back. */
export interface Requests {
  /** The list as last seen, without contacting iCloud. */
  peek: { params: object; result: Snapshot | undefined };
  /** The list as it is now. */
  load: { params: object; result: Snapshot };
  suggest: { params: object; result: string };
  reserve: { params: { email: string; label: string }; result: Address };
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

export async function send<T extends keyof Requests>(
  type: T,
  params: Requests[T]["params"],
): Promise<Response<Requests[T]["result"]>> {
  return chrome.runtime.sendMessage({ type, ...params });
}

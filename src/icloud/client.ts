/**
 * Everything Ghost Apple knows about iCloud lives in this folder. If Apple changes
 * something, this is the only place that should need fixing.
 *
 * The API is private and undocumented. See docs/icloud-api.md for how each
 * fact below was established. This file never reads cookies: the browser
 * attaches them to the requests by itself.
 */

const SETUP_URL = "https://setup.icloud.com/setup/ws/1";
const WEB_ORIGIN = "https://www.icloud.com";
const TIMEOUT_MS = 15_000;
const SERVICE_TTL_MS = 5 * 60_000;
const NOTE = "Created with Ghost Apple";

export const SIGN_IN_URL = `${WEB_ORIGIN}/`;
export const HOST_PERMISSION = "https://*.icloud.com/*";

export type ICloudErrorKind =
  | "signed-out"
  /** Signed in, but the mail service refuses the session. Usually web access is off. */
  | "web-access-off"
  | "no-icloud-plus"
  | "limit-reached"
  | "offline"
  | "unexpected";

export class ICloudError extends Error {
  readonly kind: ICloudErrorKind;
  /** Safe to show the user. Never contains URLs, cookies or account IDs. */
  readonly detail: string | undefined;

  constructor(kind: ICloudErrorKind, detail?: string) {
    super(detail ? `${kind}: ${detail}` : kind);
    this.name = "ICloudError";
    this.kind = kind;
    this.detail = detail;
  }
}

export interface Address {
  id: string;
  email: string;
  label: string;
  active: boolean;
  /** Milliseconds since the epoch, 0 if Apple did not say. */
  createdAt: number;
}

export interface Session {
  /** Whether "Keep me signed in" was ticked. Undefined if Apple did not say. */
  staysSignedIn: boolean | undefined;
}

type Json = Record<string, unknown>;
type Fetch = (url: string, init: RequestInit) => Promise<Response>;

interface Reply {
  status: number;
  ok: boolean;
  /** Undefined when the body was not a JSON object. */
  body: Json | undefined;
}

/**
 * iCloud ignores the session unless the request carries icloud.com's Origin,
 * which only a network rule can set. The rule applies to requests that this
 * extension makes outside of any tab, and to nothing else.
 */
export function originRule(extensionHost: string) {
  return {
    id: 1,
    action: {
      type: "modifyHeaders" as const,
      requestHeaders: [
        { header: "Origin", operation: "set" as const, value: WEB_ORIGIN },
        { header: "Referer", operation: "set" as const, value: `${WEB_ORIGIN}/` },
      ],
    },
    condition: {
      requestDomains: ["icloud.com"],
      initiatorDomains: [extensionHost],
      tabIds: [-1],
      resourceTypes: ["xmlhttprequest" as const],
    },
  };
}

export class ICloudClient {
  readonly #fetch: Fetch;
  readonly #now: () => number;
  #service: { url: string; session: Session; at: number } | undefined;

  constructor(options: { fetch?: Fetch; now?: () => number } = {}) {
    this.#fetch = options.fetch ?? ((url, init) => fetch(url, init));
    this.#now = options.now ?? Date.now;
  }

  /** Asks Apple whether this browser is signed in. Throws an ICloudError if not usable. */
  async connect(): Promise<Session> {
    this.#service = undefined;
    return (await this.#getService()).session;
  }

  /** All addresses, newest first. */
  async list(): Promise<Address[]> {
    return (await this.#entries()).map(parseAddress).sort((a, b) => b.createdAt - a.createdAt);
  }

  async #entries(): Promise<unknown[]> {
    const { hmeEmails } = await this.#call("GET", "/v2/hme/list");
    if (!Array.isArray(hmeEmails)) throw unexpected("no address list in the reply");
    return hmeEmails;
  }

  /** Asks Apple for a candidate. Nothing exists on the account until reserve(). */
  async suggest(): Promise<string> {
    const { hme } = await this.#call("POST", "/v1/hme/generate");
    if (typeof hme !== "string" || !hme.includes("@")) throw unexpected("no address in the reply");
    return hme;
  }

  /** Creates a suggested address on the account. */
  async reserve(email: string, label: string): Promise<Address> {
    try {
      const { hme } = await this.#call("POST", "/v1/hme/reserve", { hme: email, label, note: NOTE });
      return parseAddress(hme);
    } catch (error) {
      // The reply got lost or was unreadable, so the address may exist anyway.
      // Look, rather than retry: a retry could use up a second address.
      if (error instanceof ICloudError && (error.kind === "offline" || error.kind === "unexpected")) {
        const existing = await this.list().catch(() => []);
        const created = existing.find((address) => address.email === email);
        if (created) return created;
      }
      throw error;
    }
  }

  async relabel(id: string, label: string): Promise<void> {
    // Apple stores the label and the note together, so send the note back as it
    // is now. Otherwise a note written elsewhere could be lost.
    const entry = (await this.#entries()).find((entry) => isObject(entry) && entry.anonymousId === id);
    if (!isObject(entry)) throw unexpected("the address no longer exists");
    await this.#call("POST", "/v1/hme/updateMetaData", { anonymousId: id, label, note: entry.note });
  }

  /** While an address is inactive, Apple does not forward its mail. */
  async setActive(id: string, active: boolean): Promise<void> {
    await this.#call("POST", `/v1/hme/${active ? "reactivate" : "deactivate"}`, { anonymousId: id });
  }

  async #getService() {
    if (this.#service && this.#now() - this.#service.at < SERVICE_TTL_MS) return this.#service;

    const { status, ok, body } = await this.#request("POST", `${SETUP_URL}/validate`);
    if ([401, 403, 421, 450].includes(status)) throw new ICloudError("signed-out");
    if (!ok || !body) throw unexpected(`session check, HTTP ${status}`);
    // The password was accepted, but the two-factor code is still outstanding.
    if (body.success === false || body.hsaChallengeRequired === true) throw new ICloudError("signed-out");
    if (!isObject(body.webservices)) throw unexpected("no services in the session check");

    const mail = body.webservices.premiummailsettings;
    if (!isObject(mail) || (mail.status !== undefined && mail.status !== "active")) {
      throw new ICloudError("no-icloud-plus");
    }
    if (typeof mail.url !== "string" || !isAppleUrl(mail.url)) throw unexpected("unknown mail server");

    const staysSignedIn = typeof body.isExtendedLogin === "boolean" ? body.isExtendedLogin : undefined;
    this.#service = { url: mail.url.replace(/\/+$/, ""), session: { staysSignedIn }, at: this.#now() };
    return this.#service;
  }

  async #call(method: "GET" | "POST", path: string, data?: Json): Promise<Json> {
    const send = async () => this.#request(method, (await this.#getService()).url + path, data);
    const refused = (reply: Reply) => [401, 403, 421].includes(reply.status);

    let reply = await send();
    if (refused(reply)) {
      // The session may have changed since the last check. Checking again throws
      // "signed-out" if it is over. A refused request did nothing, so resending is safe.
      this.#service = undefined;
      reply = await send();
    }

    const { status, ok, body } = reply;
    // Changes may be confirmed without a result. Callers check the fields they need.
    if (ok && body?.success === true) return isObject(body.result) ? body.result : {};

    const error = isObject(body?.error) ? body.error : {};
    const message = typeof error.errorMessage === "string" ? error.errorMessage : "";
    const code = String(error.errorCode ?? "");
    if (code === "-41015" || status === 429 || /\blimit\b/i.test(message)) throw new ICloudError("limit-reached");
    if (status === 403 || /icloud\+|subscri/i.test(message)) throw new ICloudError("no-icloud-plus");
    if (refused(reply)) throw new ICloudError("web-access-off");
    throw unexpected([`HTTP ${status}`, code && `code ${code}`].filter(Boolean).join(", "));
  }

  async #request(method: "GET" | "POST", url: string, data?: Json): Promise<Reply> {
    let status: number, ok: boolean, text: string;
    try {
      const response = await this.#fetch(url, {
        method,
        credentials: "include",
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        ...(data && { body: JSON.stringify(data) }),
      });
      ({ status, ok } = response);
      text = await response.text();
    } catch {
      throw new ICloudError("offline");
    }

    const body = parseObject(text);
    // Apple reports a missing Origin with the same status as being signed out.
    // It is our bug, not the user's session, so do not send them to sign in.
    const reasons = [body?.error, body?.reason];
    if (!ok && reasons.some((r) => typeof r === "string" && /\borigin\b/i.test(r))) {
      throw unexpected("Apple rejected the request's origin");
    }
    return { status, ok, body };
  }
}

function unexpected(detail: string): ICloudError {
  return new ICloudError("unexpected", detail);
}

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseObject(text: string): Json | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** The mail server's address comes from a reply, so check it before sending requests there. */
function isAppleUrl(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const { protocol, hostname } = new URL(url);
  return protocol === "https:" && hostname.endsWith(".icloud.com");
}

function parseAddress(value: unknown): Address {
  if (
    !isObject(value) ||
    typeof value.anonymousId !== "string" ||
    typeof value.hme !== "string" ||
    typeof value.isActive !== "boolean"
  ) {
    throw unexpected("an address has an unknown format");
  }
  return {
    id: value.anonymousId,
    email: value.hme,
    label: typeof value.label === "string" ? value.label : "",
    active: value.isActive,
    createdAt: typeof value.createTimestamp === "number" ? value.createTimestamp : 0,
  };
}

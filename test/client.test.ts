import assert from "node:assert/strict";
import { test } from "node:test";
import { ICloudClient, type ICloudErrorKind, originRule } from "../src/icloud/client.ts";

// All data here is invented. No test contacts Apple.
const MAIL = "https://p00-maildomainws.icloud.com:443";
const VALIDATE = "POST https://setup.icloud.com/setup/ws/1/validate";
const LIST = `GET ${MAIL}/v2/hme/list`;
const GENERATE = `POST ${MAIL}/v1/hme/generate`;
const RESERVE = `POST ${MAIL}/v1/hme/reserve`;

const signedIn = {
  isExtendedLogin: true,
  webservices: { premiummailsettings: { url: MAIL, status: "active" } },
};
const older = {
  anonymousId: "a1",
  hme: "old.pond.1a@icloud.com",
  label: "shop.example",
  isActive: false,
  createTimestamp: 1000,
};
const newer = { ...older, anonymousId: "a2", hme: "new.leaf.2b@icloud.com", isActive: true, createTimestamp: 2000 };

type Answer = { status?: number; json?: unknown; text?: string } | "network-error";
const success = (result: unknown): Answer => ({ json: { success: true, result } });
const failure = (error: unknown, status = 200): Answer => ({ status, json: { success: false, error } });

/** Answers each endpoint from its own queue. The last answer repeats. */
function setup(answers: Record<string, Answer | Answer[]>) {
  const calls: { key: string; init: RequestInit }[] = [];
  const clock = { now: 0 };
  const queues = new Map(
    Object.entries({ [VALIDATE]: { json: signedIn } as Answer, ...answers }).map(([key, value]) => [key, [value].flat()]),
  );
  const client = new ICloudClient({
    now: () => clock.now,
    fetch: async (url, init) => {
      const key = `${init.method} ${url}`;
      calls.push({ key, init });
      const queue = queues.get(key);
      assert.ok(queue, `unexpected request: ${key}`);
      const answer = (queue.length > 1 ? queue.shift() : queue[0])!;
      if (answer === "network-error") throw new TypeError("NetworkError");
      return new Response(answer.text ?? JSON.stringify(answer.json), { status: answer.status ?? 200 });
    },
  });
  return { client, clock, keys: () => calls.map((call) => call.key), calls };
}

const rejectsWith = (promise: Promise<unknown>, kind: ICloudErrorKind) => assert.rejects(promise, { name: "ICloudError", kind });

test("connect reports whether the session outlives the browser", async () => {
  for (const [isExtendedLogin, expected] of [[true, true], [false, false], [undefined, undefined]]) {
    const { client } = setup({ [VALIDATE]: { json: { ...signedIn, isExtendedLogin } } });
    assert.deepEqual(await client.connect(), { staysSignedIn: expected });
  }
});

test("requests use the browser's session and have a timeout", async () => {
  const { client, calls } = setup({ [LIST]: success({ hmeEmails: [] }) });
  await client.list();
  assert.equal(calls.length, 2);
  for (const { init } of calls) {
    assert.equal(init.credentials, "include");
    assert.ok(init.signal);
  }
});

test("list returns addresses newest first", async () => {
  const { client } = setup({ [LIST]: success({ hmeEmails: [older, newer] }) });
  assert.deepEqual(await client.list(), [
    { id: "a2", email: "new.leaf.2b@icloud.com", label: "shop.example", active: true, createdAt: 2000 },
    { id: "a1", email: "old.pond.1a@icloud.com", label: "shop.example", active: false, createdAt: 1000 },
  ]);
});

test("the session check is reused for five minutes", async () => {
  const { client, clock, keys } = setup({ [LIST]: success({ hmeEmails: [] }) });
  await client.list();
  await client.list();
  assert.deepEqual(keys(), [VALIDATE, LIST, LIST]);
  clock.now = 5 * 60_000;
  await client.list();
  assert.deepEqual(keys().slice(3), [VALIDATE, LIST]);
});

test("suggest does not reserve, and reserve sends the label", async () => {
  const { client, calls, keys } = setup({
    [GENERATE]: success({ hme: newer.hme }),
    [RESERVE]: success({ hme: newer }),
  });
  assert.equal(await client.suggest(), newer.hme);
  assert.deepEqual(keys(), [VALIDATE, GENERATE]);

  assert.equal((await client.reserve(newer.hme, "shop.example")).id, "a2");
  assert.deepEqual(JSON.parse(String(calls[2]!.init.body)), {
    hme: newer.hme,
    label: "shop.example",
    note: "Created with Ghost Apple",
  });
});

const connectFailures: [string, Answer, ICloudErrorKind][] = [
  ["no session cookie", { status: 421, json: { success: false, reasonCode: "1008", error: "Missing X-APPLE-WEBAUTH-TOKEN cookie" } }, "signed-out"],
  ["two-factor code outstanding", { json: { ...signedIn, hsaChallengeRequired: true } }, "signed-out"],
  ["origin rule not applied", { status: 421, json: { success: false, reasonCode: "6001", error: "Invalid or missing Origin header" } }, "unexpected"],
  ["no Hide My Email service", { json: { webservices: { mail: { url: MAIL } } } }, "no-icloud-plus"],
  ["inactive Hide My Email service", { json: { webservices: { premiummailsettings: { url: MAIL, status: "inactive" } } } }, "no-icloud-plus"],
  ["no connection", "network-error", "offline"],
  ["Apple is down", { status: 503, text: "" }, "unexpected"],
  ["a web page instead of JSON", { text: "<html>Wi-Fi login</html>" }, "unexpected"],
  ["no services", { json: {} }, "unexpected"],
];
for (const [name, answer, kind] of connectFailures) {
  test(`connect: ${name} is "${kind}"`, () => rejectsWith(setup({ [VALIDATE]: answer }).client.connect(), kind));
}

test("connect refuses a mail server outside icloud.com", async () => {
  for (const url of ["https://icloud.com.evil.example", "http://p00-maildomainws.icloud.com", "https://evilicloud.com", "nonsense"]) {
    const { client } = setup({ [VALIDATE]: { json: { webservices: { premiummailsettings: { url } } } } });
    await rejectsWith(client.connect(), "unexpected");
  }
});

const suggestFailures: [string, Answer, ICloudErrorKind][] = [
  ["limit by code", failure({ errorCode: "-41015", errorMessage: "" }), "limit-reached"],
  ["limit by message", failure({ errorMessage: "You have reached the limit of addresses you can create right now." }), "limit-reached"],
  ["too many requests", { status: 429, text: "" }, "limit-reached"],
  ["no subscription by message", failure({ errorMessage: "Upgrade to iCloud+" }), "no-icloud-plus"],
  ["forbidden", { status: 403, text: "" }, "no-icloud-plus"],
  ["mail service refuses a valid session", { status: 401, json: { reason: "Unauthorized", error: 1 } }, "web-access-off"],
  ["origin rule not applied", { status: 401, json: { reason: "Invalid or missing Origin header", error: 1 } }, "unexpected"],
  ["unknown error", failure({ errorCode: 7 }), "unexpected"],
  ["no address", success({}), "unexpected"],
];
for (const [name, answer, kind] of suggestFailures) {
  test(`suggest: ${name} is "${kind}"`, () => rejectsWith(setup({ [GENERATE]: answer }).client.suggest(), kind));
}

test("list rejects a changed format instead of hiding addresses", async () => {
  for (const result of [{}, { hmeEmails: [{ ...older, isActive: "yes" }] }, { hmeEmails: [null] }]) {
    await rejectsWith(setup({ [LIST]: success(result) }).client.list(), "unexpected");
  }
});

test("a refused request checks the session again and resumes", async () => {
  const { client, keys } = setup({ [LIST]: [{ status: 401, json: {} }, success({ hmeEmails: [] })] });
  assert.deepEqual(await client.list(), []);
  assert.deepEqual(keys(), [VALIDATE, LIST, VALIDATE, LIST]);
});

test("a session that expired after the first check is reported as signed out", async () => {
  const { client } = setup({ [VALIDATE]: [{ json: signedIn }, { status: 421, json: {} }], [LIST]: { status: 401, json: {} } });
  await rejectsWith(client.list(), "signed-out");
});

test("reserve finds the address when Apple's reply was lost, without sending twice", async () => {
  const { client, keys } = setup({ [RESERVE]: "network-error", [LIST]: success({ hmeEmails: [older, newer] }) });
  assert.equal((await client.reserve(newer.hme, "shop.example")).id, "a2");
  assert.deepEqual(keys(), [VALIDATE, RESERVE, LIST]);
});

test("reserve reports the original problem when the address was not created", async () => {
  const lost = setup({ [RESERVE]: "network-error", [LIST]: success({ hmeEmails: [older] }) });
  await rejectsWith(lost.client.reserve(newer.hme, "shop.example"), "offline");

  const limited = setup({ [RESERVE]: failure({ errorCode: "-41015" }) });
  await rejectsWith(limited.client.reserve(newer.hme, "shop.example"), "limit-reached");
  assert.deepEqual(limited.keys(), [VALIDATE, RESERVE]);
});

test("the origin rule only covers this extension's own requests to iCloud", () => {
  assert.deepEqual(originRule("abc").condition, {
    requestDomains: ["icloud.com"],
    initiatorDomains: ["abc"],
    tabIds: [-1],
    resourceTypes: ["xmlhttprequest"],
  });
});

const UPDATE = `POST ${MAIL}/v1/hme/updateMetaData`;
const lastBody = (calls: { init: RequestInit }[]) => JSON.parse(String(calls.at(-1)?.init.body));

test("relabel keeps the note that is on the account", async () => {
  const entries = [older, { ...newer, note: "written on an iPhone" }];
  const { client, calls } = setup({ [LIST]: success({ hmeEmails: entries }), [UPDATE]: success({}) });
  await client.relabel("a2", "forum.example");
  assert.deepEqual(lastBody(calls), { anonymousId: "a2", label: "forum.example", note: "written on an iPhone" });
});

test("relabel changes nothing if the address is gone", async () => {
  const { client, keys } = setup({ [LIST]: success({ hmeEmails: [older] }) });
  await rejectsWith(client.relabel("a2", "forum.example"), "unexpected");
  assert.deepEqual(keys(), [VALIDATE, LIST]);
});

test("addresses are turned off and on by ID, also when the reply has no result", async () => {
  for (const [active, path] of [[false, "deactivate"], [true, "reactivate"]] as const) {
    const key = `POST ${MAIL}/v1/hme/${path}`;
    const { client, calls, keys } = setup({ [key]: { json: { success: true } } });
    await client.setActive("a2", active);
    assert.deepEqual(keys(), [VALIDATE, key]);
    assert.deepEqual(lastBody(calls), { anonymousId: "a2" });
  }
});

test("a refused change is reported", async () => {
  const { client } = setup({ [`POST ${MAIL}/v1/hme/deactivate`]: failure({ errorCode: 1 }) });
  await rejectsWith(client.setActive("a2", false), "unexpected");
});

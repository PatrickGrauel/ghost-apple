import assert from "node:assert/strict";
import { test } from "node:test";
import { AddressCache, type Snapshot, type Store } from "../src/address-cache.ts";

const MINUTE = 60_000;
const address = (id: string) => ({ id, email: `${id}@icloud.com`, label: "shop.example", active: true, createdAt: 1 });
const list = (...ids: string[]): Snapshot => ({ session: { staysSignedIn: true }, addresses: ids.map(address) });
const ids = (snapshot: Snapshot | undefined) => snapshot?.addresses.map(({ id }) => id);

function setup() {
  let entry: Awaited<ReturnType<Store["get"]>>;
  const state = { now: 0, fetches: 0, answer: async () => list("a") };
  const store: Store = {
    get: async () => entry,
    set: async (value) => void (entry = value),
    clear: async () => void (entry = undefined),
  };
  const fetch = () => {
    state.fetches++;
    return state.answer();
  };
  return { state, cache: new AddressCache(fetch, store, () => state.now) };
}

test("the list is fetched once and then reused", async () => {
  const { state, cache } = setup();
  assert.equal(await cache.peek(), undefined);
  assert.equal(state.fetches, 0);
  await Promise.all([cache.get(), cache.get()]);
  state.now = 4 * MINUTE;
  assert.deepEqual(ids(await cache.get()), ["a"]);
  assert.equal(state.fetches, 1);
});

test("an older list is used at once and replaced in the background", async () => {
  const { state, cache } = setup();
  await cache.get();
  state.now = 6 * MINUTE;
  state.answer = async () => list("b");
  assert.deepEqual(ids(await cache.get()), ["a"]);
  await cache.refresh();
  assert.deepEqual(ids(await cache.get()), ["b"]);
  assert.equal(state.fetches, 2);
});

test("a list over an hour old is not acted on", async () => {
  const { state, cache } = setup();
  await cache.get();
  state.now = 60 * MINUTE;
  state.answer = async () => list("b");
  assert.deepEqual(ids(await cache.get()), ["b"]);
});

test("a failed refresh keeps the old list, and the next one tries again", async () => {
  const { state, cache } = setup();
  await cache.get();
  state.answer = async () => Promise.reject(new Error("offline"));
  await assert.rejects(cache.refresh());
  assert.deepEqual(ids(await cache.peek()), ["a"]);
  state.answer = async () => list("b");
  assert.deepEqual(ids(await cache.refresh()), ["b"]);
});

test("a new address is not lost to an answer that was already on its way", async () => {
  const { state, cache } = setup();
  await cache.get();
  let arrive = (_: Snapshot) => {};
  state.answer = () => new Promise((resolve) => (arrive = resolve));
  const refresh = cache.refresh();
  await cache.add(address("new"));
  arrive(list("a"));
  assert.deepEqual(ids(await refresh), ["new", "a"]);
  assert.deepEqual(ids(await cache.peek()), ["new", "a"]);
});

test("clearing forgets everything", async () => {
  const { cache } = setup();
  await cache.get();
  await cache.clear();
  assert.equal(await cache.peek(), undefined);
});

test("a change is kept, also when an older answer arrives after it", async () => {
  const { state, cache } = setup();
  await cache.get();
  let arrive = (_: Snapshot) => {};
  state.answer = () => new Promise((resolve) => (arrive = resolve));
  const refresh = cache.refresh();
  await cache.update("a", { active: false });
  arrive(list("a"));
  await refresh;
  assert.equal((await cache.peek())?.addresses[0]?.active, false);
});

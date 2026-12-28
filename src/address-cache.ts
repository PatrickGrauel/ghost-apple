import type { Address, Session } from "./icloud/client.ts";

export interface Snapshot {
  session: Session;
  addresses: Address[];
}

interface Entry extends Snapshot {
  at: number;
}

export interface Store {
  get(): Promise<Entry | undefined>;
  set(entry: Entry): Promise<void>;
  clear(): Promise<void>;
}

/** Newer than this, the list is used as it is. */
const FRESH_MS = 5 * 60_000;
/** Up to this age it is still used at once, while a new one is fetched. */
const USABLE_MS = 60 * 60_000;

export function withChanges(addresses: Address[], id: string, changes: Partial<Address>): Address[] {
  return addresses.map((address) => (address.id === id ? { ...address, ...changes } : address));
}

/** The address list as last seen, so that iCloud is asked rarely and nobody has to wait for it. */
export class AddressCache {
  readonly #fetch: () => Promise<Snapshot>;
  readonly #store: Store;
  readonly #now: () => number;
  #pending: Promise<Snapshot> | undefined;
  /** Goes up with every change made here, to spot answers that were asked for earlier. */
  #changes = 0;

  constructor(fetch: () => Promise<Snapshot>, store: Store, now: () => number = Date.now) {
    this.#fetch = fetch;
    this.#store = store;
    this.#now = now;
  }

  /** The last known list, however old. Never contacts iCloud. */
  async peek(): Promise<Snapshot | undefined> {
    return this.#store.get();
  }

  /** A list recent enough to act on. */
  async get(): Promise<Snapshot> {
    const entry = await this.#store.get();
    const age = entry ? this.#now() - entry.at : Infinity;
    if (!entry || age >= USABLE_MS) return this.refresh();
    if (age >= FRESH_MS) this.refresh().catch(() => {});
    return entry;
  }

  /** Asks iCloud. Requests made at the same time share one answer. */
  refresh(): Promise<Snapshot> {
    this.#pending ??= this.#load().finally(() => {
      this.#pending = undefined;
    });
    return this.#pending;
  }

  async #load(): Promise<Snapshot> {
    const changes = this.#changes;
    const snapshot = await this.#fetch();
    // Something was created or changed meanwhile, so this answer may be outdated.
    if (changes !== this.#changes) return (await this.#store.get()) ?? snapshot;
    await this.#store.set({ ...snapshot, at: this.#now() });
    return snapshot;
  }

  async add(address: Address): Promise<void> {
    this.#changes++;
    const entry = await this.#store.get();
    if (entry) await this.#store.set({ ...entry, addresses: [address, ...entry.addresses] });
  }

  async update(id: string, changes: Partial<Address>): Promise<void> {
    this.#changes++;
    const entry = await this.#store.get();
    if (entry) await this.#store.set({ ...entry, addresses: withChanges(entry.addresses, id, changes) });
  }

  async clear(): Promise<void> {
    this.#changes++;
    await this.#store.clear();
  }
}

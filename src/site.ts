/** The label for a page: its domain without "www.", or "" if it is not a website. */
export function siteLabel(url: string | undefined): string {
  if (!url || !/^https?:/.test(url) || !URL.canParse(url)) return "";
  return new URL(url).hostname.replace(/^www\./, "");
}

/**
 * The active addresses made for a site, best match first. "shop.example" and
 * "login.shop.example" count as the same site, but an exact match wins.
 */
export function addressesFor<T extends { label: string; active: boolean }>(site: string, addresses: T[]): T[] {
  if (!site) return [];
  const exact: T[] = [];
  const related: T[] = [];
  for (const address of addresses) {
    const label = address.label.trim().toLowerCase().replace(/^www\./, "");
    if (!address.active || !label.includes(".")) continue;
    if (label === site) exact.push(address);
    else if (site.endsWith(`.${label}`) || label.endsWith(`.${site}`)) related.push(address);
  }
  return [...exact, ...related];
}

import type { Failure } from "./messages.ts";

export function failureText({ kind, detail }: Failure): string {
  switch (kind) {
    case "signed-out":
      return "You're signed out of iCloud.";
    case "web-access-off":
      return "iCloud refused access. Turn on “Access iCloud Data on the Web” in your Apple Account settings.";
    case "no-icloud-plus":
      return "Hide My Email needs an iCloud+ subscription.";
    case "limit-reached":
      return "Apple isn't allowing more addresses right now. Try again later.";
    case "offline":
      return "Can't reach iCloud. Check your connection.";
    case "no-permission":
      return "Ghost Apple needs access to icloud.com.";
    case "internal":
      return "Something went wrong in Ghost Apple. Reload it and try again.";
    case "unexpected":
      return `iCloud sent an unexpected reply${detail ? ` (${detail})` : ""}.`;
  }
}

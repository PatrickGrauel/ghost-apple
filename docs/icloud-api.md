# iCloud's private Hide My Email API

Apple does not document this API, and it can change at any time. Last checked 2026-12-28.

## Calls

| Call | Purpose |
|---|---|
| `POST https://setup.icloud.com/setup/ws/1/validate` | Check the session. `webservices.premiummailsettings.url` is the account's mail server. |
| `GET {mail server}/v2/hme/list` | List addresses |
| `POST {mail server}/v1/hme/generate` | Suggest an address. Creates nothing. |
| `POST {mail server}/v1/hme/reserve` with `hme`, `label`, `note` | Create the suggested address |
| `POST {mail server}/v1/hme/updateMetaData` with `anonymousId`, `label`, `note` | Relabel. The note is sent back unchanged, because both are stored together |
| `POST {mail server}/v1/hme/deactivate` or `reactivate` with `anonymousId` | Turn off or on |

## What the evidence is

**Seen directly**, without an account:

- Without `Origin: https://www.icloud.com`, `validate` answers 421 `Invalid or missing Origin header`. With it, 421 `Missing X-APPLE-WEBAUTH-TOKEN cookie`. The status is the same, so the client reads the message.
- `hme/list` behaves the same way with status 401.
- The header rule works in Zen 1.28b (Gecko 162). In Chrome 159 it works too: with the rule `validate` answers `Missing X-APPLE-WEBAUTH-TOKEN cookie`, without it `Invalid or missing Origin header`. Chrome attaches icloud.com cookies to these requests whatever their `SameSite` value.

**From other projects' code and bug reports**, not confirmed here:

- Error code `-41015`, "You have reached the limit of addresses you can create right now".
- `isExtendedLogin` means "Keep me signed in" was ticked.
- 401 from the mail server with a valid session: "Access iCloud Data on the Web" is off. 403: no iCloud+.

## Containers

Each Firefox container has its own cookies, and an extension's requests always use the ones from outside any container. So sign in to iCloud in a tab without a container. The extension then works on sites in every container.

Firefox has no way to send an extension's request with a container's cookies ([bug 1670278](https://bugzilla.mozilla.org/show_bug.cgi?id=1670278)). Zen opens tabs created by an extension outside any container, even in a workspace that has one, so Ghost Apple's own button leads to the right place.

## Sources and licences

No code was copied. These projects were read to learn the protocol:

- [dedoussis/icloud-hide-my-email-browser-extension](https://github.com/dedoussis/icloud-hide-my-email-browser-extension) (MIT), including issues 20, 36, 62 and 63
- [xenos1337/apple-hme](https://github.com/xenos1337/apple-hme) (MIT)
- [fanckush/better-passwords-extension](https://github.com/fanckush/better-passwords-extension) (MIT)
- [lroolle/ihme-cli](https://github.com/lroolle/ihme-cli) (MIT)

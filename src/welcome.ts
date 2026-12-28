import { failureText } from "./failure-text.ts";
import { HOST_PERMISSION, SIGN_IN_URL } from "./icloud/client.ts";
import { type Failure, send } from "./messages.ts";
import { ALL_SITES } from "./site-access.ts";

/* Opens once, after installing. Guides new users through signing in to iCloud. */

interface Action {
  text: string;
  run: () => unknown;
}

function showStep(id: string, text: string, action?: Action): void {
  const step = document.getElementById(id)!;
  step.classList.toggle("done", !action);
  step.querySelector("p")!.textContent = text;
  const button = step.querySelector("button")!;
  button.hidden = !action;
  button.textContent = action?.text ?? "";
  button.onclick = action ? () => void action.run() : null;
}

const openICloud: Action = { text: "Open iCloud", run: () => chrome.tabs.create({ url: SIGN_IN_URL }) };
const allow = (origin: string): Action => ({
  text: "Allow access",
  run: async () => {
    if (await chrome.permissions.request({ origins: [origin] })) await check();
  },
});

function showProblem(error: Failure): void {
  if (error.kind === "signed-out") {
    showStep("account", "Sign in on Apple's page and tick “Keep me signed in”. Then come back to this tab.", openICloud);
  } else if (error.kind === "no-permission") {
    showStep("account", failureText(error), allow(HOST_PERMISSION));
  } else {
    showStep("account", failureText(error), { text: "Check again", run: check });
  }
}

let checking = false;

async function check(): Promise<void> {
  if (checking) return;
  checking = true;
  try {
    if (await chrome.permissions.contains({ origins: [ALL_SITES] })) {
      showStep("access", "Allowed. It appears when you click into an email field.");
    } else {
      showStep("access", "Ghost Apple looks for email fields, and sends nothing about the pages you visit.", allow(ALL_SITES));
    }
    const reply = await send("load", {});
    if (!reply.ok) return showProblem(reply.error);
    const count = reply.value.addresses.length;
    showStep("account", `You're signed in, with ${count} ${count === 1 ? "address" : "addresses"} so far.`);
  } finally {
    checking = false;
  }
}

async function showTips(): Promise<void> {
  // Chrome also lists a command of its own.
  const command = (await chrome.commands.getAll()).find(({ name }) => name === "fill");
  if (command?.shortcut) {
    document.querySelector("kbd")!.textContent = command.shortcut.replace("MacCtrl", "Control");
    document.getElementById("shortcut")!.hidden = false;
  }
  const { isOnToolbar } = await chrome.action.getUserSettings();
  document.getElementById("pin")!.hidden = isOnToolbar !== false;
}

// Coming back from Apple's page: carry on without a click.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void check();
});
void check();
void showTips();

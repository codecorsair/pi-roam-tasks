# Tasks

When your session has tasks, a **Tasks** chip below the composer shows how many are complete. Click or tap it to open the plan over the chat. The chip does not appear when the list is empty, and opening the popover never adds a split or tab. Close it to return to the chat without clearing the plan.

Ask the agent to make a task plan and keep it up to date as it works. For example: “Track the release checks in Tasks. Mark anything waiting on someone else as blocked.” The popover shows progress, nested tasks and their statuses. Expand a task with a disclosure arrow to see its details. The popover is read-only and is available where Roam shows a message composer for the session.

## Setup

From the repository root, run `pi-roam plugin install "$(pwd)/roam-plugins/tasks"` on the Roam host. Use Pi Roam 1.10 or later in the 1.x series. In **Settings → Agent tools → Task tools**, you can disable individual agent tools or hide the tool set for a place. This does not hide existing plans. To disable the plugin itself, use `pi-roam plugin off jbcode.tasks`.

## Data and agent tools

The plan belongs to the session, not to a device or a specific subagent. People with permission to read that session can see it. Agents of that session with the tools enabled can list, add, patch, or remove tasks under `jbcode__tasks__tools`. Avoid putting secrets in titles or details.

- IDs are stable and never reused. Plans allow 200 tasks and three levels; a tool can change up to 50 targets atomically. Add parents before adding their children.
- Statuses are **Pending**, **In progress**, **Blocked**, and **Done**. Finish descendants before marking their parent done (or update them in the same call).
- Removing a task removes its subtree and requires a reason. Completed tasks stay in the plan until explicitly removed. There are no timers or automatic clearing.
- Plans are stored in Roam’s durable session data, not in the checkout. Terminal `todo-herdr` lists are separate and aren’t imported.

## Development checks

Run `bun run test:roam-tasks` from the repository root for the model tests. With the Pi Roam 1.10 SDK resolvable from this directory, run the real-server test here with Node:

```sh
node --import @earendil-works/pi-roam/v1/testing/register --test test/roam.test.ts
```

Prefix that command with `PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=/path/to/chromium` to include desktop and phone-width browser assertions. The test uses a disposable Pi and scripted model; no provider credentials are needed.

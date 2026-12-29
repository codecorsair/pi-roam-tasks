# Tasks for Pi Roam

Give your agent a durable checklist and see its progress without leaving the chat. The **Tasks** chip below the composer shows how many items are complete. Open it to see the plan, including nested work, blocked items, and details.

![The Tasks popover above the composer showing a completed release check, a nested CI task, and an expanded pending item](https://cdn.jsdelivr.net/npm/@jbcode/pi-roam-tasks@0.1.1/media/tasks.png)

## Install

Requires Pi Roam 1.10 or later in the 1.x series. On the Roam host:

Tested with Pi Roam hosts on Linux, macOS (Apple silicon) and Windows. Pi Roam’s own Windows support is still in progress.

```sh
pi-roam plugin install npm:@jbcode/pi-roam-tasks
```

You can also paste `npm:@jbcode/pi-roam-tasks` into **Add plugin** on Roam’s Plugins page.

### Quick install with your agent

Paste into a Roam chat:

> Install `npm:@jbcode/pi-roam-tasks` on this Pi from the public npm registry and verify that `jbcode.tasks` is loaded. Report any permission, dependency, or restart requirement.

For agents: use `pi__control__plugins__install` with `source: "npm:@jbcode/pi-roam-tasks"` if available. Otherwise, on the target Pi’s host, run `pi-roam plugin install npm:@jbcode/pi-roam-tasks --yes` after the user explicitly requests installation. Check the result with `pi__control__plugins__list` or `pi-roam plugin list --json`. If the install is blocked, report what needs attention rather than changing the Pi’s settings.

## Try it

> Track the release checks in Tasks. Split verification into unit tests and CI, mark work waiting on someone else as blocked, and update the plan as you go.

The chip appears once the session has tasks. Click or tap it to open the plan without adding a split or tab. Expand any item that has a disclosure arrow to see more detail. The popover is read-only: ask the agent to update the plan. Closing the popover doesn’t clear anything.

## Where the plan lives

- The plan belongs to the **session**, not a checkout, device, or individual subagent. Anyone who can read the session can see it. Don’t put secrets in task titles or details.
- Agents in that session can use the `jbcode__tasks__tools` tool set to **list**, **add**, **patch**, or **remove** tasks. You can manage agent access under **Settings → Agent tools → Task tools**. Disabling the tools doesn’t hide a plan that already exists.
- Statuses are **Pending**, **In progress**, **Blocked**, and **Done**. A parent can’t be marked done until its descendants are done; the agent may finish them in the same update.
- Plans support up to 200 tasks and three levels. IDs are stable; each mutation can change up to 50 targets atomically. Removal requires a reason and removes the task’s subtree. Completed items stay until removed.
- Tasks stores the plan in Roam and doesn’t write a plan file into your repository.

To disable: `pi-roam plugin off jbcode.tasks`.

MIT license.

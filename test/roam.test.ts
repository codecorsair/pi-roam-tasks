import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx, sessionOf, until, type SessionId } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
  BROWSER_SKIP, callAnswer, DESKTOP, ids, openPage, owner, person, PHONE, TEST_MODEL_PROVIDER, testModelProvider, testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { SessionTasks } from "../contract.ts";

const root = fileURLToPath(new URL("../", import.meta.url));

function script(code: string) {
  return callAnswer("codemode", { code });
}

// Run with the Roam SDK and its register hook; no API keys or personal Pi data are used.
test("Roam tools publish a private session plan atomically and preserve it across restart", { timeout: 90_000 }, async () => {
  const plugins = [root, TEST_MODEL_PROVIDER];
  let page = BROWSER_SKIP ? undefined : await openPage({ plugins, as: owner, viewport: DESKTOP }, ctx);
  let server = page?.server ?? await testServer({ plugins }, ctx);
  try {
    const by = await owner(server, ctx);
    const stranger = await person(server, { name: "No access" }, ctx);
    const pi = await server.host.root(async (call) => (await call.get(Things, {})).pi({}, call), ctx);
    const ns = "tools.jbcode__tasks__tools__";
    const provider = await testModelProvider(server, { workspace: pi, by, script: [
      script(`return await ${ns}add({ tasks: [{ title: "Verify release", status: "in-progress" }, { title: "Write notes", details: "Record the release decision." }] });`),
      "Added roots.",
      script(`
        const child = await ${ns}add({ tasks: [{ parentId: 1, title: "Run CI", status: "blocked" }] });
        let refused = false;
        try { await ${ns}patch({ tasks: [{ id: 2, status: "done" }, { id: 1, status: "done" }] }); }
        catch { refused = true; }
        const snapshot = await ${ns}list({});
        if (!refused || child.ids[0] !== 3 || snapshot.tasks[1].status !== "pending") throw Error("non-atomic patch");
        return await ${ns}patch({ tasks: [{ id: 1, status: "done" }, { id: 3, status: "done" }] });
      `),
      "Finished checks.",
      script(`return await ${ns}remove({ ids: [1], reason: "Discard the obsolete release branch" });`),
      "Removed branch.",
    ] }, ctx);
    const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
    const create = (name: string) => server.host.root(async (call) => sessionOf((await makeWorkspace(
      await call.get(Things, {}), SessionWorkspace,
      { workspace: pi, name, by: { kind: "person", person: by.person }, input: { model, shared: false } }, call,
    )).workspace), ctx);
    const session = await create("Tracked work");
    const other = await create("Unrelated work");
    const reader = await person(server, { name: "Read only", in: [session], role: "viewer" }, ctx);
    const attach = async (id: SessionId, who = reader) => {
      const client = await server.client(who, ctx);
      return client.hold(SessionTasks, { session: id }, ctx, { follow: ["tasks"] });
    };
    const send = (requestId: "roots" | "finish" | "remove") => server.host.root(async (call) => {
      const control = await call.get(SessionControl, { session });
      await control.send({ requestId, text: requestId, author: { kind: "person", person: by.person, name: by.name } }, call);
      const deadline = Date.now() + 12_000;
      while (Date.now() < deadline) {
        const answer = await control.answer({}, call);
        if (answer.state === "idle" &&
          answer.answers.at(-1)?.text === ({ roots: "Added roots.", finish: "Finished checks.", remove: "Removed branch." })[requestId]) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.fail(`No completed answer for ${requestId}: ${JSON.stringify(await control.answer({}, call))}`);
    }, ctx);

    const plan = await attach(session);
    await until(plan.state, ({ kind }) => kind === "live", ctx);
    assert.equal(plan.tasks?.value.length, 0);
    assert.deepEqual([...plan.granted].sort(), ["read", "tasks"]);
    const deny = await attach(session, stranger);
    await until(deny.state, ({ kind }) => kind === "failed", ctx);
    assert.equal(deny.tasks, undefined);
    deny.release();

    const path = `/w/${pi}/${session}?app=pi.coding.app`;
    if (page) {
      await page.open(path);
      await page.browser.click("[data-tasks-shortcut]");
      await page.browser.wait("Boolean(document.querySelector('[data-tasks-pane]')?.textContent.includes('No tasks yet'))");
    }
    await send("roots");
    await until(plan.tasks!, (tasks) => tasks.length === 2, ctx);
    assert.deepEqual(plan.tasks?.value.map(({ id, status }) => [id, status]), [[1, "in-progress"], [2, "pending"]]);
    if (page) {
      await page.browser.wait("Boolean(document.querySelector('[data-task-id=\"1\"] [data-task-status=in-progress]'))");
      assert.equal(await page.browser.evaluate(`(() => {
        const chat = document.querySelector('[contenteditable=true]')?.getBoundingClientRect();
        const pane = document.querySelector('[data-tasks-pane]')?.getBoundingClientRect();
        return !!chat?.width && !!pane?.width && chat.right <= pane.left;
      })()`), true, "Tasks and the composer sit side by side on desktop");
    }
    await send("finish");
    await until(plan.tasks!, (tasks) => tasks[2]?.status === "done", ctx);
    assert.deepEqual(plan.tasks?.value.map(({ id, parentId, status }) => [id, parentId, status]),
      [[1, null, "done"], [2, null, "pending"], [3, 1, "done"]]);
    if (page) {
      await page.browser.wait(`Boolean(document.querySelector('[data-task-id="1"] [data-task-id="3"] [data-task-status=done]'))`);
      await page.browser.click('[data-task-id="2"] summary');
      assert.equal(await page.browser.evaluate(`document.querySelector('[data-task-id="2"] details').open`), true);
      await page.browser.size(PHONE);
      const close = 'button[aria-label="Close Tasks"]';
      await page.browser.click(close);
      await page.browser.click("[data-tasks-shortcut]");
      await page.browser.wait(`(() => {
        const pane = document.querySelector('[data-tasks-pane]')?.getBoundingClientRect();
        const chat = document.querySelector('[contenteditable=true]')?.getBoundingClientRect();
        return !!pane && pane.width >= innerWidth * 0.8 && !chat?.width;
      })()`);
      await page.browser.wait(`Boolean(document.querySelector('[data-task-id="2"]'))`);
      await page.browser.click(close);
      await page.browser.wait(`Boolean(document.querySelector('[data-tasks-shortcut]')?.getBoundingClientRect().width)`);
      assert.deepEqual(page.browser.errors, []);
    }
    await send("remove");
    await until(plan.tasks!, (tasks) => tasks.length === 1, ctx);
    assert.equal(plan.tasks?.value[0]?.id, 2);
    plan.release();

    const empty = await attach(other, by);
    await until(empty.state, ({ kind }) => kind === "live", ctx);
    assert.deepEqual(empty.tasks?.value, []);
    empty.release();
    await page?.browser.close();
    page = undefined;
    server = await server.restart(ctx);
    const reopened = await attach(session);
    await until(reopened.state, ({ kind }) => kind === "live", ctx);
    assert.deepEqual(reopened.tasks?.value.map(({ id, title, status }) => [id, title, status]), [[2, "Write notes", "pending"]]);
    reopened.release();
  } finally {
    try {
      await page?.browser.close();
    } finally {
      await server.close(ctx);
    }
  }
});

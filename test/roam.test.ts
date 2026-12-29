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
      script(`return await ${ns}remove({ ids: [1, 2], reason: "Discard the obsolete release plan" });`),
      "Removed plan.",
      script(`return await ${ns}add({ tasks: [{ title: "Follow up" }] });`),
      "Added follow-up.",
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
    const send = (requestId: "roots" | "finish" | "remove" | "followup") => server.host.root(async (call) => {
      const control = await call.get(SessionControl, { session });
      await control.send({ requestId, text: requestId, author: { kind: "person", person: by.person, name: by.name } }, call);
      const deadline = Date.now() + 12_000;
      while (Date.now() < deadline) {
        const answer = await control.answer({}, call);
        if (answer.state === "idle" &&
          answer.answers.at(-1)?.text === ({ roots: "Added roots.", finish: "Finished checks.", remove: "Removed plan.", followup: "Added follow-up." })[requestId]) return;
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
    const chip = "[data-tasks-chip]";
    const popup = "[data-tasks-popup]";
    const composerWidth = "document.querySelector('[contenteditable=true]')?.getBoundingClientRect().width";
    if (page) {
      await page.open(path);
      await page.browser.wait(`Boolean(${composerWidth})`);
      assert.equal(await page.browser.evaluate(`document.querySelector('${chip}, ${popup}, [data-tasks-shortcut]')`), null);
    }
    await send("roots");
    await until(plan.tasks!, (tasks) => tasks.length === 2, ctx);
    assert.deepEqual(plan.tasks?.value.map(({ id, status }) => [id, status]), [[1, "in-progress"], [2, "pending"]]);
    if (page) {
      await page.browser.wait(`document.querySelector('${chip}')?.textContent.includes('0/2')`);
      const width = await page.browser.evaluate(composerWidth);
      await page.browser.click(chip);
      await page.browser.wait(`Boolean(document.querySelector('${popup} [data-task-id="1"] [data-task-status=in-progress]'))`);
      assert.equal(await page.browser.evaluate(composerWidth), width, "Opening Tasks does not resize the desktop composer");
    }
    await send("finish");
    await until(plan.tasks!, (tasks) => tasks[2]?.status === "done", ctx);
    assert.deepEqual(plan.tasks?.value.map(({ id, parentId, status }) => [id, parentId, status]),
      [[1, null, "done"], [2, null, "pending"], [3, 1, "done"]]);
    if (page) {
      await page.browser.wait(`Boolean(document.querySelector('${popup} [data-task-id="1"] [data-task-id="3"] [data-task-status=done]'))`);
      await page.browser.wait(`document.querySelector('${chip}')?.textContent.includes('2/3')`);
      await page.browser.click(`${popup} [data-task-id="2"] summary`);
      assert.equal(await page.browser.evaluate(`document.querySelector('${popup} [data-task-id="2"] details').open`), true);
      await page.browser.settled(popup);
      await page.browser.settled(`${popup} [data-task-id="2"] summary + div`);
      if (process.env.TASKS_SHOT) await page.browser.screenshot(process.env.TASKS_SHOT);
      const { x, end, y } = await page.browser.evaluate<{ x: number; end: number; y: number }>(`(() => {
        const range = document.createRange();
        range.selectNodeContents(document.querySelector('${popup} [data-task-id="2"] summary + div'));
        const text = range.getBoundingClientRect();
        return { x: text.left + 1, end: text.right - 1, y: (text.top + text.bottom) / 2 };
      })()`);
      await page.browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      await page.browser.call("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
      for (const fraction of [0.25, 0.5, 0.75, 1]) {
        await page.browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: x + (end - x) * fraction, y, button: "left", buttons: 1, clickCount: 1 });
      }
      await page.browser.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: end, y, button: "left", buttons: 0, clickCount: 1 });
      assert.match(await page.browser.evaluate<string>("getSelection().toString()"), /release decision/,
        "Task details can be selected in the popover");
      await page.browser.escape();
      await page.browser.wait(`document.querySelector('${popup}') === null && document.activeElement === document.querySelector('${chip}')`);
      await page.browser.size(PHONE);
      await page.browser.wait("document.querySelector('[data-coding-app=phone]') !== null");
      const phoneWidth = await page.browser.evaluate(composerWidth);
      assert.ok(typeof phoneWidth === "number" && phoneWidth > 0);
      await page.browser.click(chip);
      await page.browser.wait(`Boolean(document.querySelector('${popup} [data-task-id="2"]'))`);
      assert.equal(await page.browser.evaluate(composerWidth), phoneWidth, "Opening Tasks does not resize the phone composer");
      assert.equal(await page.browser.evaluate(`(() => {
        const box = document.querySelector('${popup}').getBoundingClientRect();
        return box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
      })()`), true, "The phone popover fits in the viewport");
      await page.browser.click(`${popup} button[aria-label="Close Tasks"]`);
      await page.browser.wait(`document.querySelector('${popup}') === null`);
      await page.browser.click(chip);
      await page.browser.wait(`Boolean(document.querySelector('${popup}'))`);
    }
    await send("remove");
    await until(plan.tasks!, (tasks) => tasks.length === 0, ctx);
    if (page) {
      await page.browser.wait(`document.querySelector('${chip}, ${popup}') === null`);
      assert.deepEqual(page.browser.errors, []);
    }
    await send("followup");
    await until(plan.tasks!, (tasks) => tasks[0]?.id === 4, ctx);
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
    assert.deepEqual(reopened.tasks?.value.map(({ id, title, status }) => [id, title, status]), [[4, "Follow up", "pending"]]);
    reopened.release();
  } finally {
    try {
      await page?.browser.close();
    } finally {
      await server.close(ctx);
    }
  }
});

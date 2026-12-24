import assert from "node:assert/strict";
import { test } from "node:test";
import { change, TaskError, type TaskState } from "../model.ts";

test("adds tasks with stable IDs and defaults without modifying its input", () => {
  const before: TaskState = { nextId: 1, tasks: [] };
  Object.freeze(before.tasks);
  Object.freeze(before);

  const after = change(before, { kind: "add", tasks: [
    { title: "  Plan  " },
    { title: "Review", details: " First pass\nThen proofread ", status: "blocked" },
  ] });

  assert.deepEqual(after, { nextId: 3, tasks: [
    { id: 1, parentId: null, title: "Plan", details: "", status: "pending" },
    { id: 2, parentId: null, title: "Review", details: "First pass\nThen proofread", status: "blocked" },
  ] });
  assert.deepEqual(before, { nextId: 1, tasks: [] });
});

function tree(): TaskState {
  let state = change({ nextId: 1, tasks: [] }, { kind: "add", tasks: [{ title: "Parent" }, { title: "Other" }] });
  state = change(state, { kind: "add", tasks: [{ parentId: 1, title: "Child", details: "Old details" }] });
  return change(state, { kind: "add", tasks: [{ parentId: 3, title: "Grandchild" }] });
}

test("applies completion and reopening to the final tree, not intermediate patch states", () => {
  const before = tree();
  const unchanged = structuredClone(before);
  for (const task of before.tasks) Object.freeze(task);
  Object.freeze(before.tasks);
  Object.freeze(before);

  assert.throws(() => change(before, { kind: "patch", tasks: [{ id: 1, status: "done" }, { id: 3, status: "done" }] }), {
    name: "TaskError", message: /unfinished descendants/,
  });
  assert.deepEqual(before, unchanged);

  const complete = change(before, { kind: "patch", tasks: [
    { id: 1, status: "done" }, { id: 3, status: "done" }, { id: 4, status: "done" },
  ] });
  assert.deepEqual(complete.tasks.map(({ status }) => status), ["done", "pending", "done", "done"]);
  assert.throws(() => change(complete, { kind: "patch", tasks: [{ id: 4, status: "blocked" }] }), TaskError);
  assert.throws(() => change(complete, { kind: "add", tasks: [{ parentId: 1, title: "New" }] }), TaskError);

  const reopened = change(complete, { kind: "patch", tasks: [
    { id: 4, status: "in-progress" }, { id: 3, status: "pending", details: "" }, { id: 1, status: "pending" },
  ] });
  assert.deepEqual(reopened.tasks.map(({ status }) => status), ["pending", "pending", "pending", "in-progress"]);
  assert.equal(reopened.tasks[2].details, "");
});

test("can move an ancestor beneath its former child when the final graph is acyclic", () => {
  const before = tree();
  assert.throws(() => change(before, { kind: "patch", tasks: [{ id: 1, parentId: 3 }] }), {
    name: "TaskError", message: /cycle/,
  });
  const after = change(before, { kind: "patch", tasks: [{ id: 1, parentId: 3 }, { id: 3, parentId: null }] });
  assert.deepEqual(after.tasks.map(({ id, parentId }) => [id, parentId]), [[1, 3], [2, null], [3, null], [4, 3]]);
});

test("removes a whole subtree even when the selection overlaps, without reusing any IDs", () => {
  const before = tree();
  const removed = change(before, { kind: "remove", ids: [3, 1], reason: "No longer needed" });
  assert.deepEqual(removed, { nextId: 5, tasks: [before.tasks[1]] });
  assert.equal(before.tasks.length, 4);

  const empty = change(removed, { kind: "remove", ids: [2], reason: "Obsolete" });
  const restored: TaskState = JSON.parse(JSON.stringify(empty));
  const added = change(restored, { kind: "add", tasks: [{ title: "New plan" }] });
  assert.equal(added.tasks[0].id, 5);
  assert.equal(added.nextId, 6);
});

test("rejects duplicates and unknown targets atomically instead of partially applying commands", () => {
  const before = tree();
  const unchanged = structuredClone(before);
  assert.throws(() => change(before, { kind: "patch", tasks: [{ id: 1, title: "Changed" }, { id: 1, status: "blocked" }] }), /duplicate/);
  assert.throws(() => change(before, { kind: "patch", tasks: [{ id: 1, title: "Changed" }, { id: 27, status: "blocked" }] }), /27 does not exist/);
  assert.throws(() => change(before, { kind: "patch", tasks: [{ id: 1 }] }), /needs at least one field/);
  assert.throws(() => change(before, { kind: "remove", ids: [1, 1], reason: "Wrong plan" }), /duplicate/);
  assert.throws(() => change(before, { kind: "remove", ids: [1, 27], reason: "Wrong plan" }), /27 does not exist/);
  assert.throws(() => change(before, { kind: "remove", ids: [1], reason: "  " }), /reason must not be blank/);
  assert.deepEqual(before, unchanged);
});

test("requires add parents to already exist and keeps hierarchy at three levels", () => {
  const before = tree();
  assert.throws(() => change(before, { kind: "add", tasks: [{ title: "New parent" }, { title: "New child", parentId: 5 }] }), /before the batch/);
  assert.throws(() => change(before, { kind: "add", tasks: [{ title: "Orphan", parentId: 37 }] }), /existing task/);
  assert.throws(() => change(before, { kind: "patch", tasks: [{ id: 2, parentId: 37 }] }), /parent 37 does not exist/);
  assert.throws(() => change(before, { kind: "add", tasks: [{ title: "Level four", parentId: 4 }] }), /3 levels/);
  assert.throws(() => change(before, { kind: "patch", tasks: [{ id: 1, parentId: 2 }] }), /3 levels/);
  const after = change(before, { kind: "add", tasks: [{ title: "Sibling", parentId: 3 }] });
  assert.deepEqual(after.tasks.map(({ id, parentId }) => [id, parentId]), [[1, null], [2, null], [3, 1], [4, 3], [5, 3]]);
});

test("enforces the per-operation and session caps, but cascades may exceed the batch cap", () => {
  const empty: TaskState = { nextId: 1, tasks: [] };
  const root = change(empty, { kind: "add", tasks: [{ title: "Plan" }] });
  const children = Array.from({ length: 50 }, () => ({ title: "Task", parentId: 1 }));
  assert.throws(() => change(root, { kind: "add", tasks: [...children, children[0]] }), /between 1 and 50/);
  assert.throws(() => change(root, { kind: "add", tasks: [] }), /between 1 and 50/);
  assert.throws(() => change(root, { kind: "patch", tasks: [] }), /between 1 and 50/);
  assert.throws(() => change(root, { kind: "remove", ids: [], reason: "Obsolete" }), /between 1 and 50/);

  let full = root;
  for (const batch of [children, children, children, children.slice(1)]) {
    full = change(full, { kind: "add", tasks: batch });
  }
  assert.equal(full.tasks.length, 200);
  assert.throws(() => change(full, { kind: "add", tasks: [{ title: "Overflow" }] }), /limit is 200/);
  const ids = Array.from({ length: 51 }, (_, index) => index + 1);
  const patches = ids.map((id) => ({ id, title: "Revised" }));
  assert.throws(() => change(full, { kind: "patch", tasks: patches }), /between 1 and 50/);
  assert.throws(() => change(full, { kind: "remove", ids, reason: "Obsolete" }), /between 1 and 50/);
  const updated = change(full, { kind: "patch", tasks: patches.slice(0, 50) });
  assert.equal(updated.tasks.filter(({ title }) => title === "Revised").length, 50);
  assert.equal(updated.tasks.length, 200);
  assert.deepEqual(change(full, { kind: "remove", ids: [1], reason: "Obsolete" }), { nextId: 201, tasks: [] });
});

test("bounds title, details and removal reason by Unicode code points", () => {
  const before = tree();
  const title = "🤝".repeat(120);
  const details = "🤝".repeat(1000);
  const reason = "🤝".repeat(200);
  const after = change(before, { kind: "patch", tasks: [{ id: 1, title, details }] });
  assert.equal(after.tasks[0].title, title);
  assert.equal(after.tasks[0].details, details);
  assert.equal(change(after, { kind: "remove", ids: [2], reason }).tasks.length, 3);
  assert.throws(() => change(before, { kind: "add", tasks: [{ title: `${title}x` }] }), /title.*120/);
  assert.throws(() => change(before, { kind: "patch", tasks: [{ id: 1, details: `${details}x` }] }), /details.*1000/);
  assert.throws(() => change(before, { kind: "remove", ids: [1], reason: `${reason}x` }), /reason.*200/);
});

test("rejects unsafe controls and bidi controls even at trimmed edges", () => {
  const before = tree();
  const unchanged = structuredClone(before);
  for (const unsafe of ["\u001b", "\u0085", "\u061c", "\u202e", "\u2066", "\t", "\r"]) {
    assert.throws(() => change(before, { kind: "add", tasks: [{ title: `${unsafe}Title` }] }), /unsafe control/);
    assert.throws(() => change(before, { kind: "patch", tasks: [{ id: 1, details: `Details${unsafe}` }] }), /unsafe control/);
    assert.throws(() => change(before, { kind: "remove", ids: [1], reason: `Reason${unsafe}` }), /unsafe control/);
  }
  assert.throws(() => change(before, { kind: "add", tasks: [{ title: "   " }] }), /title must not be blank/);
  assert.throws(() => change(before, { kind: "add", tasks: [{ title: "First\nsecond" }] }), /single line/);
  assert.throws(() => change(before, { kind: "remove", ids: [1], reason: "First\u2028second" }), /single line/);
  assert.deepEqual(before, unchanged);
});

test("rejects duplicate stored IDs and additions that would exhaust safe IDs", () => {
  const before = tree();
  const duplicated = { ...before, tasks: [...before.tasks, before.tasks[0]] };
  assert.throws(() => change(duplicated, { kind: "remove", ids: [1], reason: "Obsolete" }), /duplicate task ID/);
  const lastId = { nextId: Number.MAX_SAFE_INTEGER - 1, tasks: [] };
  assert.throws(() => change(lastId, { kind: "add", tasks: [{ title: "One" }, { title: "Two" }] }), /no safe task IDs/);
  const added = change(lastId, { kind: "add", tasks: [{ title: "One" }] });
  assert.equal(added.tasks[0].id, Number.MAX_SAFE_INTEGER - 1);
  assert.equal(added.nextId, Number.MAX_SAFE_INTEGER);
});

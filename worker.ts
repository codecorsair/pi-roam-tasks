import { agentTool, defineFacet, invalid, obj } from "@earendil-works/pi-roam/v1";
import { admitBySessionAccess, defineDoc } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, SessionHarness, switchedTools, switchesTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { Add, Changed, Patch, Remove, SessionTasks, TaskList, TASKS_SWITCHES, tasksPlugin, TasksToolsKind } from "./contract.ts";
import { change, TaskError, type TaskState } from "./model.ts";

const Plan = defineDoc<TaskState>({
  kind: tasksPlugin.id("plan"),
  version: 1,
  scope: "session",
  initial: () => ({ nextId: 1, tasks: [] }),
  // Mutations replace the bounded task list. Store that snapshot instead of the equivalent replacement delta.
  checkpointWhen: () => true,
});

function mutate(state: TaskState, command: Parameters<typeof change>[1]): number[] {
  const before = state.tasks;
  let after: TaskState;
  try {
    after = change(state, command);
  } catch (error) {
    if (error instanceof TaskError) throw invalid("args", error.message);
    throw error;
  }
  state.nextId = after.nextId;
  state.tasks = after.tasks;
  switch (command.kind) {
    case "add": return after.tasks.slice(before.length).map(({ id }) => id);
    case "patch": return command.tasks.map(({ id }) => id);
    case "remove": {
      const surviving = new Set(after.tasks.map(({ id }) => id));
      return before.filter(({ id }) => !surviving.has(id)).map(({ id }) => id);
    }
  }
}

const list = defineTool({
  name: agentTool(TasksToolsKind.name, "list"),
  description: "Read this session's work plan, including stable task IDs and parent IDs. Null parentId means a top-level task.",
  parameters: obj({}),
  structuredOutputSchema: obj({ tasks: TaskList }),
  replay: "safe",
  execute: async (_args, api, context) =>
    answered(await api.commit(async (tx) => ({ tasks: (await tx.doc(Plan)).tasks.map((task) => ({ ...task })) }), context)),
});

const add = defineTool({
  name: agentTool(TasksToolsKind.name, "add"),
  description: "Add tasks to this session's live work plan atomically. Tasks start pending unless given a status. " +
    "Omit parentId or use null for root tasks; create parents in a prior call. Returns the new IDs in input order.",
  parameters: Add,
  structuredOutputSchema: Changed,
  replay: "unsafe",
  execute: async ({ tasks }, api, context) =>
    answered({ ids: await api.commit(async (tx) => mutate(await tx.doc(Plan), { kind: "add", tasks }), context) }),
});

const patch = defineTool({
  name: agentTool(TasksToolsKind.name, "patch"),
  description: "Change tasks in this session's work plan atomically. Leave out unchanged fields; use null parentId to " +
    "move to the root and empty details to clear. A done task cannot have unfinished descendants. Returns updated IDs.",
  parameters: Patch,
  structuredOutputSchema: Changed,
  replay: "unsafe",
  execute: async ({ tasks }, api, context) =>
    answered({ ids: await api.commit(async (tx) => mutate(await tx.doc(Plan), { kind: "patch", tasks }), context) }),
});

const remove = defineTool({
  name: agentTool(TasksToolsKind.name, "remove"),
  description: "Remove tasks and their descendants from this session's work plan atomically. Give a short reason. " +
    "Prefer marking completed tasks done. Returns all removed IDs, including descendants.",
  parameters: Remove,
  structuredOutputSchema: Changed,
  replay: "unsafe",
  execute: async ({ ids, reason }, api, context) =>
    answered({ ids: await api.commit(async (tx) => mutate(await tx.doc(Plan), { kind: "remove", ids, reason }), context) }),
});

export default defineFacet((host, self) => {
  switchedTools(self, TasksToolsKind, [list, add, patch, remove]);
  switchesTools(self, TasksToolsKind, {
    names: TASKS_SWITCHES,
    seed: "Tasks",
    description: "Read and maintain the session's live task plan beside the chat.",
    instructions: "Use for multi-step work or when asked to track progress. Read any existing plan before changing it. " +
      "Prefer updating stable IDs and checking off finished work; don't clear tasks at the end of a turn. " +
      "People with access to this session can read task text, so keep it concise and don't include secrets.",
  });
  host.serve(SessionTasks, (_params, _principal, _admitted, object) => {
    const harness = object.registry(SessionHarness);
    object.retryOn(harness);
    const plan = object.follow(harness, async (open, observer, context) => {
      const observed = await open.durable.observeDoc(Plan, observer, context);
      if (observed !== undefined) return observed;
      // Durable cannot attach to a missing document; create the empty plan, then observe the latest committed value.
      await open.durable.commit(async (tx) => { await tx.doc(Plan); }, context);
      return open.durable.observeDoc(Plan, observer, context);
    });
    return { tasks: () => object.derive([plan], ([value]) => value.tasks) };
  }, { admit: admitBySessionAccess(SessionTasks) });
});

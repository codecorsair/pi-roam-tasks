export const STATUSES = ["pending", "in-progress", "blocked", "done"] as const;
export type Status = typeof STATUSES[number];
export type Task = { id: number; parentId: number | null; title: string; details: string; status: Status };
export type TaskState = { nextId: number; tasks: Task[] };
export type AddTask = { parentId?: number | null; title: string; details?: string; status?: Status };
export type PatchTask = { id: number; parentId?: number | null; title?: string; details?: string; status?: Status };

export class TaskError extends Error {
  override name = "TaskError";
}

export const TASK_LIMIT = 200;
export const BATCH_LIMIT = 50;
export const DEPTH_LIMIT = 3;
export const TITLE_LIMIT = 120;
export const DETAILS_LIMIT = 1000;
export const REASON_LIMIT = 200;
const UNSAFE_TEXT = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u206F]/u;
const LINE_SEPARATOR = /[\n\u2028\u2029]/u;

type Command =
  | { kind: "add"; tasks: AddTask[] }
  | { kind: "patch"; tasks: PatchTask[] }
  | { kind: "remove"; ids: number[]; reason: string };

function text(value: string, field: string, max: number, multiline = false): string {
  if (typeof value !== "string") throw new TaskError(`${field} must be text`);
  if (UNSAFE_TEXT.test(value)) throw new TaskError(`${field} contains an unsafe control character`);
  if (!multiline && LINE_SEPARATOR.test(value)) throw new TaskError(`${field} must be a single line`);
  const trimmed = value.trim();
  if (!multiline && !trimmed) throw new TaskError(`${field} must not be blank`);
  let length = 0;
  for (const _ of trimmed) {
    if (++length > max) throw new TaskError(`${field} must be at most ${max} characters`);
  }
  return trimmed;
}

function status(value: Status): Status {
  if (!STATUSES.includes(value)) throw new TaskError("invalid task status");
  return value;
}

function checkBatch(items: unknown[], field: string): void {
  if (!Array.isArray(items) || items.length < 1 || items.length > BATCH_LIMIT) {
    throw new TaskError(`${field} must contain between 1 and ${BATCH_LIMIT} entries`);
  }
}

function target(tasks: Map<number, Task>, seen: Set<number>, id: number): Task {
  const task = tasks.get(id);
  if (!task) throw new TaskError(`task ${id} does not exist`);
  if (seen.has(id)) throw new TaskError(`duplicate target task ID ${id}`);
  seen.add(id);
  return task;
}

function validateTree(tasks: Map<number, Task>): void {
  for (const task of tasks.values()) {
    const ancestors = new Set([task.id]);
    for (let id = task.parentId; id !== null;) {
      if (ancestors.has(id)) throw new TaskError(`task ${task.id} has a parent cycle`);
      const parent = tasks.get(id);
      if (!parent) throw new TaskError(`parent ${id} does not exist`);
      ancestors.add(id);
      id = parent.parentId;
    }
    if (ancestors.size > DEPTH_LIMIT) throw new TaskError(`task ${task.id} exceeds ${DEPTH_LIMIT} levels`);
    // Applying this to every edge also forbids unfinished descendants at any depth.
    if (task.status !== "done" && task.parentId !== null && tasks.get(task.parentId)?.status === "done") {
      throw new TaskError(`done task ${task.parentId} has unfinished descendants`);
    }
  }
}

/** Apply one atomic mutation. Additions can only reference parents from before this batch. */
export function change(state: TaskState, command: Command): TaskState {
  let nextId = state.nextId;
  const tasks = new Map<number, Task>();
  if (!Number.isSafeInteger(nextId) || nextId < 1) throw new TaskError("nextId must be a positive safe integer");
  if (state.tasks.length > TASK_LIMIT) throw new TaskError(`task limit is ${TASK_LIMIT}`);
  for (const task of state.tasks) {
    if (!Number.isSafeInteger(task.id) || task.id < 1 || task.id >= nextId) {
      throw new TaskError("stored task IDs must be positive safe integers below nextId");
    }
    if (tasks.has(task.id)) throw new TaskError(`duplicate task ID ${task.id}`);
    tasks.set(task.id, { ...task });
  }

  switch (command.kind) {
    case "add": {
      checkBatch(command.tasks, "tasks");
      if (tasks.size + command.tasks.length > TASK_LIMIT) throw new TaskError(`task limit is ${TASK_LIMIT}`);
      if (!Number.isSafeInteger(nextId + command.tasks.length)) throw new TaskError("no safe task IDs remain");
      for (const draft of command.tasks) {
        if (!draft || typeof draft !== "object") throw new TaskError("each new task must be an object");
        const parentId = draft.parentId ?? null;
        // By the state invariant, all pre-batch IDs are strictly below state.nextId.
        if (parentId !== null && (!tasks.has(parentId) || parentId >= state.nextId)) {
          throw new TaskError("parentId for a new task must identify an existing task from before the batch");
        }
        const id = nextId++;
        tasks.set(id, {
          id,
          parentId,
          title: text(draft.title, "title", TITLE_LIMIT),
          details: draft.details === undefined ? "" : text(draft.details, "details", DETAILS_LIMIT, true),
          status: draft.status === undefined ? "pending" : status(draft.status),
        });
      }
      break;
    }
    case "patch": {
      checkBatch(command.tasks, "tasks");
      const seen = new Set<number>();
      for (const patch of command.tasks) {
        if (!patch || typeof patch !== "object") throw new TaskError("each patch must be an object");
        const task = target(tasks, seen, patch.id);
        const { parentId, title, details, status: nextStatus } = patch;
        if (parentId === undefined && title === undefined && details === undefined && nextStatus === undefined) {
          throw new TaskError(`patch for task ${task.id} needs at least one field to update`);
        }
        if (parentId !== undefined) task.parentId = parentId;
        if (title !== undefined) task.title = text(title, "title", TITLE_LIMIT);
        if (details !== undefined) task.details = text(details, "details", DETAILS_LIMIT, true);
        if (nextStatus !== undefined) task.status = status(nextStatus);
      }
      break;
    }
    case "remove": {
      checkBatch(command.ids, "ids");
      text(command.reason, "reason", REASON_LIMIT);
      const removed = new Set<number>();
      for (const id of command.ids) target(tasks, removed, id);

      // Include children of any removed task until the whole cascade is marked.
      let previousSize: number;
      do {
        previousSize = removed.size;
        for (const { id, parentId } of tasks.values()) {
          if (parentId !== null && removed.has(parentId)) removed.add(id);
        }
      } while (removed.size !== previousSize);
      for (const id of removed) tasks.delete(id);
      break;
    }
    default:
      throw new TaskError("unknown mutation kind");
  }
  validateTree(tasks);
  return { nextId, tasks: [...tasks.values()].sort((a, b) => a.id - b.id) };
}

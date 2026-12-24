import { arr, int, lit, nullable, obj, opt, Session, SessionId, str, union, whileFollowed } from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { BATCH_LIMIT, DETAILS_LIMIT, REASON_LIMIT, STATUSES, TASK_LIMIT, TITLE_LIMIT } from "./model.ts";

export { tasksPlugin } from "./plugin.ts";
import { tasksPlugin } from "./plugin.ts";
export const TASKS_SWITCHES = ["list", "add", "patch", "remove"] as const;
export const TasksToolsKind = tasksPlugin.thing("tools", toolSwitches(TASKS_SWITCHES, "Tasks"));

const Id = int({ min: 1, max: Number.MAX_SAFE_INTEGER });
const ParentId = nullable(Id);
const Title = str({ min: 1, max: TITLE_LIMIT });
const Details = str({ max: DETAILS_LIMIT });
const Status = union(STATUSES.map((status) => lit(status)));
const Task = obj({ id: Id, parentId: ParentId, title: Title, details: Details, status: Status });
export const TaskList = arr(Task, { max: TASK_LIMIT });
export const Changed = obj({ ids: arr(Id, { max: TASK_LIMIT }) });

const OptionalFields = { parentId: opt(ParentId), details: opt(Details), status: opt(Status) };
export const Add = obj({ tasks: arr(obj({ ...OptionalFields, title: Title }), { min: 1, max: BATCH_LIMIT }) });
export const Patch = obj({ tasks: arr(obj({ ...OptionalFields, id: Id, title: opt(Title) }), { min: 1, max: BATCH_LIMIT }) });
export const Remove = obj({ ids: arr(Id, { min: 1, max: BATCH_LIMIT }), reason: str({ min: 1, max: REASON_LIMIT }) });

// The worker offers only the plan of its own session, with the same Read grant as the transcript and no write members.
export const SessionTasks = tasksPlugin.remote("session-tasks", {
  version: 1,
  params: { session: SessionId },
  hostAddress: ({ session }) => Session({ session }),
  admission: obj({}),
  state: { tasks: whileFollowed(TaskList) },
  ticks: { read: { gives: ["tasks"] } },
});

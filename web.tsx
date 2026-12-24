import { Chip } from "@earendil-works/elanor-react";
import { defineFacet, formatNumber, Translations } from "@earendil-works/pi-roam/v1";
import {
  CheckIcon,
  CheckRow,
  ErrorLine,
  ExpandMoreIcon,
  TaskAltIcon,
  useHeld,
  useMessages,
  WarningIcon,
  type SidePartToken,
} from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import {
  composerPart,
  SessionParts,
  sidePart,
  useSessionSide,
  type ComposerButtonProps,
  type SidePartProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useId, useMemo } from "react";
import { SessionTasks, TASKS_SWITCHES, tasksPlugin, TasksToolsKind } from "./contract.ts";
import type { Status, Task } from "./model.ts";
import styles from "./web.module.css";

const TasksPane: SidePartToken<undefined> = { part: tasksPlugin.id("pane") };
const READ_TASKS = ["tasks"] as const;

const messages = tasksPlugin.messages({
  en: {
    title: "Tasks",
    progress: "Task completion",
    completed: (done: number, total: number) => `${formatNumber(done)} of ${formatNumber(total)} complete`,
    activeCount: (count: number) => `${formatNumber(count)} in progress`,
    blockedCount: (count: number) => `${formatNumber(count)} blocked`,
    loading: "Loading tasks…",
    unavailable: "Tasks aren’t available in this session.",
    loadFailed: (error: string) => `Couldn’t load tasks: ${error}`,
    emptyTitle: "No tasks yet",
    emptyHint: "Ask your agent to make a task plan for this session.",
    list: "Session task list",
    pending: "Pending",
    inProgress: "In progress",
    blocked: "Blocked",
    done: "Done",
    toolsTitle: "Task tools",
    toolsNote: "Agents can track work in a shared task plan for the session. These switches control the agent tools, not the Tasks pane.",
    toolsHidden: "Agents here and below get no task tools. Existing plans can still be viewed in the Tasks pane.",
    toolList: "List session tasks",
    toolAdd: "Add tasks to the plan",
    toolPatch: "Update tasks in the plan",
    toolRemove: "Remove tasks from the plan",
  },
});

export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  self.contribute(SessionParts, [
    sidePart({
      token: TasksPane,
      title: messages.message("title"),
      icon: TaskAltIcon,
      component: TasksPaneView,
      placement: "beside",
    }),
  ]);
  // The Coding app's own route doesn't draw SessionParts header items. Its composer shortcut (and the native + menu)
  // use the same area opener, which presents the pane as a tab on phones and honors the person's arrangement.
  composerPart(self, { slot: "below", part: tasksPlugin.id("shortcut"), component: TasksShortcut });
  switchesPage(self, TasksToolsKind, {
    makeRow: CheckRow,
    title: messages.message("toolsTitle"),
    icon: TaskAltIcon,
    switches: TASKS_SWITCHES,
    note: messages.message("toolsNote"),
    hiddenLine: messages.message("toolsHidden"),
    labels: {
      list: { label: messages.message("toolList") },
      add: { label: messages.message("toolAdd") },
      patch: { label: messages.message("toolPatch") },
      remove: { label: messages.message("toolRemove") },
    },
  });
});

const statusKey = {
  pending: "pending",
  "in-progress": "inProgress",
  blocked: "blocked",
  done: "done",
} as const satisfies Record<Status, string>;

function countDone(tasks: readonly Task[]) {
  return tasks.filter(({ status }) => status === "done").length;
}

function TasksShortcut({ where: { session } }: ComposerButtonProps) {
  const side = useSessionSide();
  const { t } = useMessages(messages);
  if (session === undefined || side === undefined) return null;
  return (
    <Chip.Root
      className={styles.shortcut}
      data-tasks-shortcut=""
      onClick={() => side.open(TasksPane)}
      render={<button type="button" />}
      variant="soft"
    >
      <Chip.Icon><TaskAltIcon /></Chip.Icon>
      <Chip.Label>{t("title")}</Chip.Label>
    </Chip.Root>
  );
}

function TasksPaneView({ session }: SidePartProps<undefined>) {
  const { t } = useMessages(messages);
  const state = useHeld(SessionTasks, { session }, READ_TASKS);
  const heading = useId();
  const tasks = state.kind === "ready" ? state.held.data.tasks : undefined;
  const hasTasks = tasks !== undefined && tasks.length > 0;
  return (
    <section className={styles.pane} aria-labelledby={heading} data-tasks-pane="" data-state={state.kind}>
      <header className={styles.header}>
        <h2 className={styles.heading} id={heading}>{t("title")}</h2>
        {hasTasks ? <TaskProgress tasks={tasks} /> : null}
      </header>
      {hasTasks ? (
        <div className={styles.body} role="region" aria-label={t("list")} tabIndex={0}>
          <TaskList tasks={tasks} />
        </div>
      ) : (
        <div className={styles.body}>
          {state.kind === "failed" ? <ErrorLine text={t("loadFailed", state.error)} /> : (
            <div className={styles.message} role="status">
              {state.kind === "loading" ? t("loading") : state.kind === "unavailable" ? state.why ?? t("unavailable") : (
                <><strong>{t("emptyTitle")}</strong><p>{t("emptyHint")}</p></>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function TaskProgress({ tasks }: { readonly tasks: readonly Task[] }) {
  const { t } = useMessages(messages);
  const done = countDone(tasks);
  const inProgress = tasks.filter(({ status }) => status === "in-progress").length;
  const blocked = tasks.filter(({ status }) => status === "blocked").length;
  const completed = t("completed", done, tasks.length);
  return (
    <div className={styles.progress}>
      <div className={styles.counts} role="status">
        <span className={styles.completed}>{completed}</span>
        {inProgress === 0 ? null : <span className={styles.activeCount}>{t("activeCount", inProgress)}</span>}
        {blocked === 0 ? null : <span className={styles.blockedCount}>{t("blockedCount", blocked)}</span>}
      </div>
      <progress aria-label={t("progress")} aria-valuetext={completed} value={done} max={tasks.length} />
    </div>
  );
}

type ByParent = ReadonlyMap<number | null, readonly Task[]>;

function TaskList({ tasks }: { readonly tasks: readonly Task[] }) {
  const byParent = useMemo(() => {
    const groups = new Map<number | null, Task[]>();
    for (const task of tasks) {
      const group = groups.get(task.parentId);
      if (group === undefined) groups.set(task.parentId, [task]);
      else group.push(task);
    }
    return groups;
  }, [tasks]);
  return <TaskBranch byParent={byParent} parent={null} />;
}

function TaskBranch({ byParent, parent }: { readonly byParent: ByParent; readonly parent: number | null }) {
  const tasks = byParent.get(parent);
  if (tasks === undefined) return null;
  return (
    <ul className={parent === null ? styles.list : styles.branch} role="list">
      {tasks.map((task) => (
        <li key={task.id} className={styles.item} data-task-id={task.id}>
          <TaskRow task={task} />
          <TaskBranch byParent={byParent} parent={task.id} />
        </li>
      ))}
    </ul>
  );
}

function TaskRow({ task }: { readonly task: Task }) {
  const { t } = useMessages(messages);
  const hasDetails = task.details !== "";
  const text = (
    <>
      <span className={styles.mark} aria-hidden="true">
        {task.status === "done" ? <CheckIcon /> : task.status === "blocked" ? <WarningIcon /> : null}
      </span>
      <span className={styles.labels}>
        <span className={styles.taskTitle} dir="auto">{task.title}</span>
        <span className={styles.badge}>{t(statusKey[task.status])}</span>
      </span>
    </>
  );
  return hasDetails ? (
    <details className={styles.disclosure} data-task-status={task.status}>
      <summary className={styles.row}>
        {text}
        <ExpandMoreIcon className={styles.caret} aria-hidden="true" />
      </summary>
      <div className={styles.details} dir="auto">{task.details}</div>
    </details>
  ) : <div className={styles.row} data-task-status={task.status}>{text}</div>;
}

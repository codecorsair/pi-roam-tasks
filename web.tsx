import { Chip, IconButton } from "@earendil-works/elanor-react";
import { defineFacet, formatNumber, type SessionId, Translations } from "@earendil-works/pi-roam/v1";
import {
  CheckIcon,
  CheckRow,
  CloseIcon,
  ExpandMoreIcon,
  Popover,
  TaskAltIcon,
  useHeld,
  useMessages,
  usePopup,
  WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { composerPart, type ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo } from "react";
import { SessionTasks, TASKS_SWITCHES, tasksPlugin, TasksToolsKind } from "./contract.ts";
import type { Status, Task } from "./model.ts";
import styles from "./web.module.css";

const READ_TASKS = ["tasks"] as const;

const messages = tasksPlugin.messages({
  en: {
    title: "Tasks",
    chipCount: (done: number, total: number) => `${formatNumber(done)}/${formatNumber(total)}`,
    chipLabel: (done: number, total: number) => `Tasks: ${formatNumber(done)} of ${formatNumber(total)} complete`,
    close: "Close Tasks",
    progress: "Task completion",
    completed: (done: number, total: number) => `${formatNumber(done)} of ${formatNumber(total)} complete`,
    activeCount: (count: number) => `${formatNumber(count)} in progress`,
    blockedCount: (count: number) => `${formatNumber(count)} blocked`,
    list: "Session task list",
    pending: "Pending",
    inProgress: "In progress",
    blocked: "Blocked",
    done: "Done",
    toolsTitle: "Task tools",
    toolsNote: "Agents can track work in a shared task plan for the session. These switches control the agent tools, not the progress chip.",
    toolsHidden: "Agents here and below get no task tools. Existing plans can still be opened from the progress chip.",
    toolList: "List session tasks",
    toolAdd: "Add tasks to the plan",
    toolPatch: "Update tasks in the plan",
    toolRemove: "Remove tasks from the plan",
  },
});

export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  composerPart(self, { slot: "below", part: tasksPlugin.id("progress"), component: TasksChip });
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

function TasksChip({ where: { session } }: ComposerButtonProps) {
  return session === undefined ? null : <SessionTasksChip key={session} session={session} />;
}

function SessionTasksChip({ session }: { readonly session: SessionId }) {
  const state = useHeld(SessionTasks, { session }, READ_TASKS);
  const tasks = state.kind === "ready" ? state.held.data.tasks : undefined;
  return tasks === undefined || tasks.length === 0 ? null : <TasksPopover tasks={tasks} />;
}

function TasksPopover({ tasks }: { readonly tasks: readonly Task[] }) {
  const { t } = useMessages(messages);
  const popup = usePopup();
  const done = countDone(tasks);
  return (
    <Popover.Root popup={popup}>
      <Popover.Trigger
        render={
          <Chip.Root
            className={styles.chip}
            data-tasks-chip=""
            render={<button type="button" aria-label={t("chipLabel", done, tasks.length)} />}
            variant="soft"
          />
        }
      >
        <Chip.Icon><TaskAltIcon /></Chip.Icon>
        <Chip.Label>{t("title")} {t("chipCount", done, tasks.length)}</Chip.Label>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner align="start" side="top" sideOffset={6}>
          <Popover.Popup
            className={styles.popup}
            data-tasks-popup=""
            // Do not let the composer's focus-preserving handler cancel selection inside the portaled list.
            onMouseDown={(event) => event.stopPropagation()}
          >
            <header className={styles.header}>
              <div className={styles.titleRow}>
                <Popover.Title className={styles.heading}>{t("title")}</Popover.Title>
                <Popover.Close render={<IconButton aria-label={t("close")} density="compact" hierarchy="tertiary" />}>
                  <CloseIcon />
                </Popover.Close>
              </div>
              <TaskProgress tasks={tasks} />
            </header>
            <div className={styles.body} role="region" aria-label={t("list")} tabIndex={0}>
              <TaskList tasks={tasks} />
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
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

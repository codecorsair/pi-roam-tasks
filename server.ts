import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { TASKS_SWITCHES, tasksPlugin, TasksToolsKind } from "./contract.ts";

const TasksSwitches = tasksPlugin.thingValue(TasksToolsKind, "switches", switchesValue(TASKS_SWITCHES));

export default defineFacet((host) => {
  serveToolSwitches(host, TasksToolsKind, TASKS_SWITCHES, TasksSwitches);
});

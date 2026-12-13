import type { TaskStatus } from "@cundangqi/contracts";

export const TASK_STATUS_TRANSITIONS: Record<
  TaskStatus,
  readonly TaskStatus[]
> = {
  todo: ["done", "cancelled"],
  done: ["todo"],
  cancelled: ["todo"],
};

export function assertTaskStatusTransition(
  from: TaskStatus,
  to: TaskStatus,
): void {
  if (from === to) return;
  if (!TASK_STATUS_TRANSITIONS[from].includes(to)) {
    throw new Error(`INVALID_TASK_STATUS_TRANSITION: ${from} -> ${to}`);
  }
}

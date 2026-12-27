let csrf = "";
export const setCsrf = (t: string) => {
  csrf = t;
};

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message?: string) {
    super(message ?? code);
    this.status = status;
    this.code = code;
  }
}

const onUnauthorized = new Set<() => void>();
export const subscribeUnauthorized = (fn: () => void) => {
  onUnauthorized.add(fn);
  return () => {
    onUnauthorized.delete(fn);
  };
};

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (method !== "GET" && csrf) headers["X-CSRF-Token"] = csrf;
  const res = await fetch(`/api${path}`, {
    method,
    headers,
    credentials: "same-origin",
    cache: "no-store",
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && path !== "/auth/login" && path !== "/auth/me") onUnauthorized.forEach((f) => f());
    throw new ApiError(res.status, json.error ?? "error", json.message);
  }
  return json as T;
}

export interface User {
  id: number;
  username: string;
  displayName: string;
  role: "admin" | "member";
  color: string;
  totpEnabled: boolean;
}
export interface Person {
  id: number;
  displayName: string;
  color: string;
  role: string;
}
export interface Exercise {
  id?: number;
  name: string;
  kind: "strength" | "cardio";
  targetSets?: number | null;
  targetReps?: number | null;
  targetWeight?: number | null;
  targetMinutes?: number | null;
  targetDistance?: number | null;
}
export interface Workout {
  id: number;
  name: string;
  description: string;
  createdBy: number | null;
  creator: string | null;
  timesScheduled: number;
  exercises: Exercise[];
}
export interface ScheduleItem {
  id: number;
  date: string;
  workoutId: number;
  name: string;
  createdBy: number | null;
  assignees: { userId: number; completed: boolean; started: boolean }[];
}

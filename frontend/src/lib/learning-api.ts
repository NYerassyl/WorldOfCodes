import { t } from "./i18n";
import { request } from "./api";
export type Problem = {
  id: string;
  lessonId: string | null;
  title: string;
  statement: string;
  difficulty: string;
  practiceLevel?: number | null;
  language: string;
  topicSlug: string;
  functionName: string;
  starterCode: string;
  rewardXp: number;
  rewardCoins: number;
  /** stdio: a whole program (stdin → stdout) in any of `languages`. */
  format?: "stdio" | "function" | "sql";
  languages?: string[];
  /** Per-test limits for each language of a whole-program problem. */
  limits?: Record<string, { timeMs: number; memoryMb: number }>;
  examples: { args: unknown[]; expected: unknown; input?: string; output?: string }[];
};
export type Course = {
  id: string;
  title: string;
  language: string;
  topics: {
    id: string;
    title: string;
    lessons: { id: string; title: string }[];
  }[];
};
export type Lesson = {
  id: string;
  title: string;
  theoryMd: string;
  prerequisiteId?: string | null;
  prerequisite?: {id:string;title:string} | null;
  topic?: {course:{language:string}};
  example?: LessonExampleData | null;
  problems: Pick<Problem, "id" | "title" | "starterCode" | "difficulty">[];
};
export type Progress = {
  lessons: { lessonId: string; state: string }[];
  completedProblems: { problemId: string }[];
};
export type Exercise = {
  id: string;
  title: string;
  description: string;
  templateCode?: string;
  rewardXp: number;
  rewardCoins: number;
};
export type Verdict = {
  explanation?: string;
  /** Compiler message when a Java or C++ program did not compile. */
  compileError?: string;
  status: string;
  passedCases: number;
  totalCases: number;
  rewarded: boolean;
  earnedXp: number;
  earnedCoins: number;
};
export const courses = () =>
  request<{ courses: Course[] }>("/learning/courses");
export const lesson = (id: string) =>
  request<{ lesson: Lesson }>(`/learning/lessons/${encodeURIComponent(id)}`);
export const startLesson = (id: string) =>
  request(`/learning/lessons/${encodeURIComponent(id)}/start`, {
    method: "POST",
  });
export const progress = () => request<Progress>("/learning/progress");
export const problems = () => request<{ problems: Problem[] }>("/problems");
export const problem = (id: string) =>
  request<{ problem: Problem }>(`/problems/${encodeURIComponent(id)}`);
export const submit = (id: string, code: string, language?: string) =>
  request<Verdict>(`/problems/${encodeURIComponent(id)}/submit`, {
    method: "POST",
    body: language ? { code, language } : { code },
    timeoutMs: 180000,
  });
export type RunResult = {
  status: string;
  stdout: string;
  stderr: string;
  compileError: string | null;
  timeMs: number | null;
  memoryBytes: number | null;
};
/** Run a whole program once on custom input. Nothing is stored or rewarded. */
export const runCode = (id: string, code: string, language: string, input: string) =>
  request<RunResult>(`/problems/${encodeURIComponent(id)}/run`, {
    method: "POST",
    body: { code, language, input },
    timeoutMs: 120000,
  });

/** Splits a Codeforces-style statement into its legend, input, output and note. */
export function statementSections(statement: string) {
  const parts = statement.split(/\n\n## (Input|Output|Note)\n/);
  const sections: { legend: string; input?: string; output?: string; note?: string } = { legend: parts[0] };
  for (let index = 1; index < parts.length; index += 2) {
    const key = parts[index].toLowerCase() as "input" | "output" | "note";
    sections[key] = parts[index + 1];
  }
  return sections;
}
export const isStdio = (problem: Pick<Problem, "format">) => problem.format === "stdio";
export const copies = () =>
  request<{ exercises: Exercise[] }>("/copy-exercises");
export const copy = (id: string) =>
  request<{ exercise: Exercise }>(`/copy-exercises/${encodeURIComponent(id)}`);
export const copyProgress = () =>
  request<{ completed: { exerciseId: string }[] }>("/copy-exercises/progress");
export const submitCopy = (id: string, code: string) =>
  request<{
    isExact: boolean;
    rewarded: boolean;
    earnedXp: number;
    earnedCoins: number;
  }>(`/copy-exercises/${encodeURIComponent(id)}/submit`, {
    method: "POST",
    body: { code },
  });

export type ProblemComment = {
  id: string;
  problemId: string;
  author: { id: string; nickname: string; avatarUrl: string | null };
  body: string;
  createdAt: string;
  updatedAt: string;
};
export type CommentPage = { comments: ProblemComment[]; nextCursor: string | null };
export const comments = (id: string, before?: string, signal?: AbortSignal) =>
  request<CommentPage>(`/problems/${encodeURIComponent(id)}/comments${before ? '?before=' + encodeURIComponent(before) : ''}`, { signal });
export const createComment = (id: string, body: string) =>
  request<ProblemComment>(`/problems/${encodeURIComponent(id)}/comments`, { method: 'POST', body: { body } });
export const updateComment = (id: string, commentId: string, body: string) =>
  request<ProblemComment>(`/problems/${encodeURIComponent(id)}/comments/${encodeURIComponent(commentId)}`, { method: 'PATCH', body: { body } });
export const deleteComment = (id: string, commentId: string) =>
  request<void>(`/problems/${encodeURIComponent(id)}/comments/${encodeURIComponent(commentId)}`, { method: 'DELETE' });

export type LessonExampleData = {
  language: 'python' | 'sql'; code: string; functionName: string;
  args: unknown[]; expected: unknown; fixture?: { setupSQL: string };
};
export const runLessonExample = (id: string, code: string, args: unknown[]) =>
  request<{ status: string; value?: unknown }>(`/learning/lessons/${encodeURIComponent(id)}/run-example`, {
    method: 'POST', body: { code, args }, timeoutMs: 180000,
  });
export const practiceLevel = (problem: Pick<Problem, 'difficulty' | 'practiceLevel'>) =>
  problem.practiceLevel ?? (problem.difficulty === "MEDIUM" ? 3 : problem.difficulty === "HARD" ? 5 : 1);
export const PRACTICE_LEVELS = [t("Easy"), t("Easy–Medium"), t("Medium"), t("Medium–Hard"), t("Hard")];

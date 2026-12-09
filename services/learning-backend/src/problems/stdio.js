/**
 * Classic competitive-programming problems (Codeforces / ICPC style): the
 * solution is a whole program that reads stdin and prints stdout, so the same
 * problem can be solved in any of these languages. A problem uses this format
 * when it has no function to call (functionName is empty); C++ problems have
 * always used it. SQL problems stay query problems.
 */
export const STDIO_LANGUAGES = ['python', 'javascript', 'java', 'cpp'];

/** Per-test limits shown to players; they match the judge's container limits. */
export const STDIO_LIMITS = {
  python: { timeMs: 6000, memoryMb: 256 },
  javascript: { timeMs: 6000, memoryMb: 256 },
  java: { timeMs: 10000, memoryMb: 512 },
  cpp: { timeMs: 8000, memoryMb: 256 },
};

export function isStdioProblem(problem) {
  if (!problem || problem.language === 'sql') return false;
  return problem.functionName === '' || problem.language === 'cpp';
}

/** Languages a player may submit in for this problem. */
export function problemLanguages(problem) {
  return isStdioProblem(problem) ? [...STDIO_LANGUAGES] : [problem.language];
}

/**
 * Output comparison: line by line, ignoring trailing spaces on each line and
 * trailing blank lines (the usual "lines" checker).
 */
export function normalizeOutput(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n').split('\n').map(line => line.replace(/\s+$/, '')).join('\n').replace(/\n+$/, '');
}

export function sameOutput(actual, expected) {
  return normalizeOutput(actual) === normalizeOutput(expected);
}

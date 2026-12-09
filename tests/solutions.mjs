import { readFileSync } from "node:fs";
import { STDIO_FORMATS } from "../services/learning-backend/prisma/stdioFormat.js";

const pack = JSON.parse(
  readFileSync(
    new URL("../services/learning-backend/prisma/learning-pack.json", import.meta.url),
    "utf8",
  ),
);

// Practice problems are seeded as whole programs (stdin/stdout, see
// services/learning-backend/prisma/stdioFormat.js), so the fixtures are the
// reference Python programs of that format. SQL problems keep their queries.
const sqlSolutions = Object.fromEntries(
  pack.lessons
    .flatMap((lesson) => lesson.problems)
    .filter((problem) => problem.language === "sql" && problem.referenceCode)
    .map((problem) => [problem.id, problem.referenceCode]),
);

export const solutions = {
  ...sqlSolutions,
  ...Object.fromEntries(Object.entries(STDIO_FORMATS).map(([id, format]) => [id, format.solution])),
};

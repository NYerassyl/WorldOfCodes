# Python course (rebuild of the Python lessons)

Status: **all content is written**: the intro plus book chapters 2 to 10 = **10 modules, 58 topics, 580 quiz questions, 165 exercises**, in English and Kazakh
(`services/learning-backend/content/python/`). GPT 2 builds the backend, GPT 3 builds the frontend. GPT 1 (integrator) owns the content files:
do not edit them; ask GPT 1 if a text or a test case is wrong.

## Why

The old Python lessons were thin (almost no theory) and mixed algorithm challenges into lessons. The new course
follows the order of a well-known beginner book (chapters 2 to 10) but every text, quiz and exercise is original.
Algorithms are removed from lessons; they live only in **Challenges**.

## Structure

```
Course  python-course                     (language: python)
  Module  = Topic row in the DB           e.g. "Variables and simple data types"
    Topic = Lesson row in the DB          e.g. "Strings"
       theory  (markdown)                 -> Lesson.theoryMd
       quiz    (10 questions)             -> served by the quiz API, answers stay on the server
       exercises (3 small programs)       -> Problem rows (lessonId = the lesson), judged as whole programs
```

Modules, in this order (the files are in `services/learning-backend/content/python/`):

| # | Module | Status |
|---|--------|--------|
| 0 | Meet Python (3 topics, no coding exercises) | written |
| 1 | Variables and simple data types (7 topics) | written |
| 2 | Introducing lists | written |
| 3 | Working with lists | written |
| 4 | `if` statements | written |
| 5 | Dictionaries | written |
| 6 | User input and `while` loops | written |
| 7 | Functions | written |
| 8 | Classes | written |
| 9 | Files and exceptions (the last module) | written |

`course.json` lists the modules in order (`modules`); `plannedModules` is empty now. The backend and the
frontend must work for any number of modules and topics; new modules are added by GPT 1 as new JSON files plus one
line in `course.json`.

## Content format

One JSON file per module. Every text is an object `{ "en": "...", "kk": "..." }`; `ru` is optional and not written yet.
The API returns **one** language chosen by `?lang=` (`en`, `kk`, `ru`) and falls back to `en` when that language is missing.

```jsonc
{
  "id": "pcc-ch02", "order": 1,
  "title": {"en": "...", "kk": "..."}, "summary": {"en": "...", "kk": "..."},
  "topics": [{
    "id": "pcc-ch02-strings",                     // globally unique, becomes Lesson.id
    "title": {"en": "...", "kk": "..."},
    "theory": {"en": "markdown", "kk": "markdown"},
    "quiz": [{                                      // exactly 10
      "q": {"en": "...", "kk": "..."},              // may contain a ```python fence
      "options": {"en": ["a","b","c","d"], "kk": ["a","b","c","d"]},   // exactly 4
      "answer": 2,                                   // index into options; NEVER sent to the browser before passing
      "why": {"en": "...", "kk": "..."}              // one-sentence explanation shown after grading
    }],
    "exercises": [{                                  // exactly 3 (0 in the intro module)
      "id": "pcc-ch02-strings-1",                    // starts with the topic id; becomes Problem.id
      "title": {...},
      "statement": {"legend": {...}, "input": {...}, "output": {...}, "note": {...}},   // note optional
      "starter": "",                                 // optional starter code (may be empty)
      "cases": [{"input": "", "output": "..."}],     // stdin and expected stdout; the first case is the public sample
      "solution": "python reference program"         // used only by tests, never sent anywhere
    }]
  }]
}
```

Theory markdown uses only: `#` and `##` headings, paragraphs, `-` bullet lists, numbered lists (`1.`), fenced code
(```` ```python ```` for code, ```` ```text ```` for program output), `inline code`, `**bold**`, `*italic*`.

Exercises are judged exactly like the Codeforces-style practice problems: the whole program reads stdin and prints stdout,
output is compared line by line (trailing spaces and trailing blank lines ignored). Early modules need no input; from
module 6 on (user input) exercises read stdin. Seed them as `functionName: ''`, `language: 'python'`, `difficulty: 'EASY'`,
statement composed with `composeStatement` from `prisma/stdioFormat.js` (legend + `## Input` + `## Output` + optional `## Note`).

## Facts that the backend and the frontend must know

- **Theory markdown** uses only: `#` and `##` headings, paragraphs, `-` lists, numbered lists, fenced code (`python` and `text`), inline code, `**bold**`, `*italic*`. There are **no tables, images or HTML**.
  Some `text` fences intentionally end with an empty line (output of `print` of text that ends with a newline); keep them as they are.
- **Exercises are whole programs.** Modules 0 to 5 have no input (`cases[].input` is `""`). From module 6 (`pcc-ch07`, user input) many exercises read stdin
  (several cases each); compare stdout line by line, ignoring trailing spaces and trailing blank lines. A few exercises need `input()` to work with **no prompt**.
- **Module 9 (`pcc-ch10`, files and exceptions) writes and reads files.** Run every judged Python program with a **writable, empty, per-run working directory**
  (for example a fresh `/tmp/<run>` mounted read-write in the sandbox), otherwise `open("x.txt", "w")` fails with `PermissionError`. Network stays off.
  Programs also use `import math`, `json`, `collections.Counter` and `datetime.date` from the standard library, so the judge's Python must have the standard library.
- The judge Python version is 3.12 or newer (the content uses `str.removeprefix`, f-strings and `dict` ordering).
- Some exercises have `starter` code; a starter never already passes (the test guarantees it).
- Quiz option order is already shuffled in the content, so the correct answers are spread over A to D; do **not** shuffle again on the server.
- Quiz questions may contain a fenced `python` block, with `\n` newlines inside the question text.
- Exercise statements already contain examples in the `legend`/`output` fields; the public sample is `cases[0]`.
- Topic ids and exercise ids are stable and are used as database ids. Never rename them.

## Learning rules (the contract for both sides)

- **Quiz**: 10 questions, pass mark **7**, unlimited retries. Grading is on the server.
- **Unlock**: a topic opens when the previous topic of the course (across module borders) has its quiz passed.
  The first topic is always open. Signed-out visitors can read any theory; the quiz and the exercises need an account.
- **Topic completed** = quiz passed and all 3 exercises accepted (intro topics: quiz passed).
- **Module completed** = all its topics completed.
- **Rewards** (once each, server-side, transactional like the existing ones): first quiz pass **20 XP + 5 coins**;
  each exercise first accepted **10 XP + 3 coins**. Exercises are `rewardXp: 10`, `rewardCoins: 3`.
- Exercises must **not** appear in Challenges (`GET /problems`, the problem bank) and must **not** be picked for battles.

## Task A for GPT 2: backend

Branch `feat/python-course-backend-gpt2` from `feat/vercel-fullstack-backend`. Touch only `services/learning-backend/**`, `server/**` if a route needs wiring, and tests.

1. **Loader and seed.** Read `content/python/course.json` and the module files with static JSON imports (so Vercel bundles them).
   Idempotently seed Course `python-course` (published), one Topic per module, one Lesson per topic (`theoryMd` = English theory;
   localized text is served from the content files by id), and one Problem + its cases per exercise.
   `prerequisiteId` of each lesson = the previous lesson of the course (loader order), so unlock follows the rules above.
2. **Retire the old Python lessons.** Unpublish Course `python-foundations` (do not delete rows: users have progress).
   Detach every problem of the old Python lessons from lessons (`lessonId = null`) so they remain in Challenges: the 12 `py-*`
   problems and the `pack-*` Python problems. Remove the old Python `advanced`/pack lessons from the seed. SQL (`sql-practice`)
   and the JS/Java/C++ courses stay untouched in this task.
3. **Exercises are not challenges.** Add an additive migration: `Problem.isLessonExercise Boolean @default(false)`.
   Exclude them from `getPublicProblemBank`, `GET /problems`, battle `pickProblem`, matchmaking problem pools and friendly invites.
   `GET /problems/:id` and submit/run must keep working for them.
4. **Quiz storage.** Additive migration for quiz results, for example `QuizResult(userId, lessonId, bestScore, passedAt, attempts)`
   with a unique `(userId, lessonId)`, and a reward ledger kind for the quiz reward.
5. **API** (all additive; `lang` = `en|kk|ru`, default `en`):
   - `GET /learning/courses?lang=` keeps its shape; Python module/lesson titles come localized; add `exerciseCount` and
     `moduleSummary` (Topic summary) fields.
   - `GET /learning/lessons/:id?lang=` returns `{ lesson: { id, title, theoryMd (localized), position, module: {id,title}, course: {id,language},
     prev: {id,title}|null, next: {id,title}|null, quiz: { passMark, questions: [{ id, q, options }] }, exercises: [public problem objects] } }`.
     Never include `answer`, `why`, `solution` or hidden cases.
   - `POST /learning/lessons/:id/quiz` (auth) body `{ answers: [int ×10] }` → `{ score, total, passed, passMark, results: [{ correct, why }], answers?: [int ×10] (only when passed), rewarded, earnedXp, earnedCoins, lessonCompleted }`.
     `409 LESSON_LOCKED` if the previous topic's quiz is not passed.
   - `GET /learning/progress` adds per lesson: `unlocked`, `quizBest`, `quizPassed`, `exercisesDone`, `exercisesTotal`.
   - Exercise submit/run reuse the existing problem endpoints; `ensurePrerequisite` must return `409 LESSON_LOCKED` for locked lessons.
   - Lesson completes when the quiz is passed and every exercise is accepted (extend the existing completion logic).
6. **Tests**: unit tests with the fake Prisma pattern in `tests/service.test.js`, a Postgres integration test for
   quiz grading, rewards once, unlock chain and exclusion from `/problems`; keep `tests/python-content.test.js` green.
7. **Docs/limits**: say in the PR what is not covered. Do not merge your own PR.

## Task B for GPT 3: frontend

Branch `feat/python-course-frontend-gpt3` from `feat/vercel-fullstack-backend`. Touch only `frontend/**`. Build against the API above
(start with a local mock if the backend is not ready; the contract is fixed).

1. **Course page** (`#learn/python`): modules as sections (title, summary, `n / m topics`), topics as the existing `.lesson-path` rows
   (number circle, lock icon with a dimmed row when locked, check when completed). The "Meet Python" module comes first. Resume button goes to the first unfinished topic.
2. **Topic page** (`#learn/python/<lessonId>`): breadcrumb (course > module), title, three steps **Theory, Quiz, Exercises** with ticks, previous/next topic links,
   "next topic" button after completion. Locked topics show the lock explanation (review mode may still read them).
3. **Theory renderer** for the markdown subset in this document (lists, inline code, bold, italic, fenced code). `text` fences look like program output
   (label "Output"); `python` fences are syntax highlighted (use the already installed Lezer/CodeMirror packages, lazily) and have a copy button. No raw HTML.
4. **Quiz**: one question at a time with progress dots, options as large buttons, code in questions rendered like theory code; collect answers, then submit once.
   Results screen: score, pass/fail, per-question correct/wrong with `why`, reward, retry button; after passing, "Go to the exercises".
5. **Exercises**: the three exercises as tabs or cards with status; each shows the statement (legend, input, output, sample) and a Python editor
   (existing `Editor`, smart editing), **Run** (custom run, `POST /problems/:id/run`, empty input is fine) and **Submit** (`POST /problems/:id/submit`, `language: "python"`),
   verdict with the compile/runtime message; starter code from the content.
6. Remove the old Python lesson pages from the router for Python (`ServerLearning`/`LessonWorkspace` stay for SQL). Old links `#learn/python/py-*` redirect to `#learn/python`.
7. Respect themes (tokens only), kk/ru/en (chrome via `t()`, content via `?lang=`), mobile 375px, keyboard and screen reader access (quiz options are radio buttons).
8. Tests: unit tests for the markdown renderer and the unlock/progress helpers, update `site-shell.test.mjs`, screenshots of course page, topic (theory, quiz result, exercises) in both themes and on mobile.

## What GPT 1 delivers

Fixes to the content if the backend or frontend work shows a problem (tell GPT 1; do not edit the JSON). Russian translations later.

## Writing rules (kept by GPT 1 for every new chapter)

- Plain words for a total beginner, but never childish. One new idea at a time, a small example for each, the exact output shown.
- Every theory ends with **Key points**. Common errors are shown with the real error line, and the text says how to read it.
- Quizzes test understanding (reading code, spotting errors, "what is printed"), not trivia; wrong options are real misconceptions; the correct answer is spread over A to D.
- Exercises are easy and use only what the lessons so far have taught. Every reference solution is run by `tests/python-content.test.js`, every code sample in the theory was run and compared with its shown output.
- Kazakh terms: variable = айнымалы, string = мәтін (string), integer = бүтін сан, float = бөлшек сан, comment = түсініктеме, method = әдіс, function = функция, argument = аргумент, list = тізім, dictionary = сөздік, loop = цикл, condition = шарт, error = қате, exception = ерекше жағдай (exception). Code, keywords and library names stay in English.
- The text is original, written for this site; the book is only the order of topics.

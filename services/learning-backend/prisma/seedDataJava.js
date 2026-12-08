// Java problems. The solution is a `class Solution` with the named method; the
// Java judge (javaJudge.js) finds it by reflection, coerces the JSON args to its
// parameter types, and calls it. `cases` are [argsArray, expected].
export const javaLessons = [
  {
    id: 'java-basics',
    title: 'Java негіздері',
    theory: '# Java негіздері\n\n`class Solution` ішінде методты жаз. Нәтижені `return` арқылы қайтар — `System.out.println` емес. Жасырын тесттер серверде орындалады.',
    problems: [
      {
        id: 'java-sum-array',
        title: 'Массив элементтерінің қосындысы',
        statement: 'Бүтін сандар массивін қабылдап, барлық элементтердің қосындысын қайтар. Бос массив үшін 0 қайтар.',
        language: 'java', difficulty: 'EASY', functionName: 'sumArray',
        starterCode: 'class Solution {\n    int sumArray(int[] nums) {\n        // Шешіміңді осында жаз\n    }\n}\n',
        sampleCount: 1,
        cases: [
          [[[2, 4, 6]], 12],
          [[[]], 0],
          [[[5]], 5],
          [[[-3, 3, 10]], 10],
        ],
      },
      {
        id: 'java-is-even',
        title: 'Жұп сан',
        statement: 'Бүтін сан берілген. Егер ол жұп болса true, әйтпесе false қайтар.',
        language: 'java', difficulty: 'EASY', functionName: 'isEven',
        starterCode: 'class Solution {\n    boolean isEven(int n) {\n        // Шешіміңді осында жаз\n    }\n}\n',
        sampleCount: 1,
        cases: [
          [[4], true],
          [[7], false],
          [[0], true],
          [[-2], true],
        ],
      },
      {
        id: 'java-reverse-string',
        title: 'Жолды кері аудару',
        statement: 'Жол берілген. Таңбаларының реті кері жолды қайтар.',
        language: 'java', difficulty: 'EASY', functionName: 'reverseString',
        starterCode: 'class Solution {\n    String reverseString(String s) {\n        // Шешіміңді осында жаз\n    }\n}\n',
        sampleCount: 1,
        cases: [
          [['hello'], 'olleh'],
          [[''], ''],
          [['ab'], 'ba'],
          [['WorldOfCodes'], 'sedoCfOdlroW'],
        ],
      },
      {
        id: 'java-max-of-three',
        title: 'Үш санның үлкені',
        statement: 'Үш бүтін сан берілген. Ең үлкенін қайтар.',
        language: 'java', difficulty: 'EASY', functionName: 'maxOfThree',
        starterCode: 'class Solution {\n    int maxOfThree(int a, int b, int c) {\n        // Шешіміңді осында жаз\n    }\n}\n',
        sampleCount: 1,
        cases: [
          [[1, 2, 3], 3],
          [[9, 1, 1], 9],
          [[5, 5, 2], 5],
          [[-4, -2, -9], -2],
        ],
      },
      {
        id: 'java-count-vowels',
        title: 'Дауысты дыбыстарды санау',
        statement: 'Кіші әріппен жазылған жол берілген. Ағылшын дауысты дыбыстарының (a, e, i, o, u) санын қайтар.',
        language: 'java', difficulty: 'MEDIUM', functionName: 'countVowels',
        starterCode: 'class Solution {\n    int countVowels(String s) {\n        // Шешіміңді осында жаз\n    }\n}\n',
        sampleCount: 1,
        cases: [
          [['hello'], 2],
          [['xyz'], 0],
          [['aeiou'], 5],
          [['javascript'], 3],
        ],
      },
    ],
  },
];

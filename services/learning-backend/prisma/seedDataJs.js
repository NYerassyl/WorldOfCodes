// JavaScript battle/learning problems. Each solution is a pure function called
// with JSON args by the Node judge (jsJudge.js); `cases` are [argsArray, expected].
export const javascriptLessons = [
  {
    id: 'js-basics',
    title: 'JavaScript негіздері',
    theory: '# JavaScript негіздері\n\nФункция жаз, нәтижені `return` арқылы қайтар. `console.log` емес — тек `return`. Жасырын тесттер серверде орындалады.',
    problems: [
      {
        id: 'js-sum-array',
        title: 'Массив элементтерінің қосындысы',
        statement: 'Сандар массивін қабылдап, барлық элементтердің қосындысын қайтар. Бос массив үшін 0 қайтар.',
        language: 'javascript', difficulty: 'EASY', functionName: 'sumArray',
        starterCode: 'function sumArray(nums) {\n  // Шешіміңді осында жаз\n}\n',
        sampleCount: 1,
        cases: [
          [[[2, 4, 6]], 12],
          [[[]], 0],
          [[[5]], 5],
          [[[-3, 3, 10]], 10],
        ],
      },
      {
        id: 'js-is-even',
        title: 'Жұп сан',
        statement: 'Бүтін сан берілген. Егер ол жұп болса true, әйтпесе false қайтар.',
        language: 'javascript', difficulty: 'EASY', functionName: 'isEven',
        starterCode: 'function isEven(n) {\n  // Шешіміңді осында жаз\n}\n',
        sampleCount: 1,
        cases: [
          [[4], true],
          [[7], false],
          [[0], true],
          [[-2], true],
        ],
      },
      {
        id: 'js-reverse-string',
        title: 'Жолды кері аудару',
        statement: 'Жол берілген. Таңбаларының реті кері жолды қайтар.',
        language: 'javascript', difficulty: 'EASY', functionName: 'reverseString',
        starterCode: 'function reverseString(s) {\n  // Шешіміңді осында жаз\n}\n',
        sampleCount: 1,
        cases: [
          [['hello'], 'olleh'],
          [[''], ''],
          [['ab'], 'ba'],
          [['WorldOfCodes'], 'sedoCfOdlroW'],
        ],
      },
      {
        id: 'js-max-of-three',
        title: 'Үш санның үлкені',
        statement: 'Үш сан берілген. Ең үлкенін қайтар.',
        language: 'javascript', difficulty: 'EASY', functionName: 'maxOfThree',
        starterCode: 'function maxOfThree(a, b, c) {\n  // Шешіміңді осында жаз\n}\n',
        sampleCount: 1,
        cases: [
          [[1, 2, 3], 3],
          [[9, 1, 1], 9],
          [[5, 5, 2], 5],
          [[-4, -2, -9], -2],
        ],
      },
      {
        id: 'js-count-vowels',
        title: 'Дауысты дыбыстарды санау',
        statement: 'Кіші әріппен жазылған жол берілген. Ағылшын дауысты дыбыстарының (a, e, i, o, u) санын қайтар.',
        language: 'javascript', difficulty: 'MEDIUM', functionName: 'countVowels',
        starterCode: 'function countVowels(s) {\n  // Шешіміңді осында жаз\n}\n',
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

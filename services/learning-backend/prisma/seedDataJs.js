// JavaScript battle/learning problems. Each solution is a pure function called
// with JSON args by the Node judge (jsJudge.js); `cases` are [argsArray, expected].
export const javascriptLessons = [
  {
    id: 'js-basics',
    title: 'JavaScript basics',
    theory: '# JavaScript basics\n\nWrite a function and `return` the result. Use `return`, not `console.log`. Hidden tests run on the server.',
    problems: [
      {
        id: 'js-sum-array',
        title: 'Sum of array elements',
        statement: 'Given an array of numbers, return the sum of all elements. Return 0 for an empty array.',
        language: 'javascript', difficulty: 'EASY', functionName: 'sumArray',
        starterCode: 'function sumArray(nums) {\n  // Write your solution here\n}\n',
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
        title: 'Even number',
        statement: 'Given an integer, return true if it is even and false otherwise.',
        language: 'javascript', difficulty: 'EASY', functionName: 'isEven',
        starterCode: 'function isEven(n) {\n  // Write your solution here\n}\n',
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
        title: 'Reverse a string',
        statement: 'Given a string, return it with its characters in reverse order.',
        language: 'javascript', difficulty: 'EASY', functionName: 'reverseString',
        starterCode: 'function reverseString(s) {\n  // Write your solution here\n}\n',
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
        title: 'Largest of three',
        statement: 'Given three numbers, return the largest.',
        language: 'javascript', difficulty: 'EASY', functionName: 'maxOfThree',
        starterCode: 'function maxOfThree(a, b, c) {\n  // Write your solution here\n}\n',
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
        title: 'Count vowels',
        statement: 'Given a lowercase string, return the number of English vowels (a, e, i, o, u).',
        language: 'javascript', difficulty: 'MEDIUM', functionName: 'countVowels',
        starterCode: 'function countVowels(s) {\n  // Write your solution here\n}\n',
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

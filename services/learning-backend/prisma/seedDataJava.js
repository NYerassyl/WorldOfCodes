// Java problems. The solution is a `class Solution` with the named method; the
// Java judge (javaJudge.js) finds it by reflection, coerces the JSON args to its
// parameter types, and calls it. `cases` are [argsArray, expected].
export const javaLessons = [
  {
    id: 'java-basics',
    title: 'Java basics',
    theory: '# Java basics\n\nWrite the method inside `class Solution` and `return` the result, not `System.out.println`. Hidden tests run on the server.',
    problems: [
      {
        id: 'java-sum-array',
        title: 'Sum of array elements',
        statement: 'Given an array of integers, return the sum of all elements. Return 0 for an empty array.',
        language: 'java', difficulty: 'EASY', functionName: 'sumArray',
        starterCode: 'class Solution {\n    int sumArray(int[] nums) {\n        // Write your solution here\n    }\n}\n',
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
        title: 'Even number',
        statement: 'Given an integer, return true if it is even and false otherwise.',
        language: 'java', difficulty: 'EASY', functionName: 'isEven',
        starterCode: 'class Solution {\n    boolean isEven(int n) {\n        // Write your solution here\n    }\n}\n',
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
        title: 'Reverse a string',
        statement: 'Given a string, return it with its characters in reverse order.',
        language: 'java', difficulty: 'EASY', functionName: 'reverseString',
        starterCode: 'class Solution {\n    String reverseString(String s) {\n        // Write your solution here\n    }\n}\n',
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
        title: 'Largest of three',
        statement: 'Given three integers, return the largest.',
        language: 'java', difficulty: 'EASY', functionName: 'maxOfThree',
        starterCode: 'class Solution {\n    int maxOfThree(int a, int b, int c) {\n        // Write your solution here\n    }\n}\n',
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
        title: 'Count vowels',
        statement: 'Given a lowercase string, return the number of English vowels (a, e, i, o, u).',
        language: 'java', difficulty: 'MEDIUM', functionName: 'countVowels',
        starterCode: 'class Solution {\n    int countVowels(String s) {\n        // Write your solution here\n    }\n}\n',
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

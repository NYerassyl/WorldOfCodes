// C++ problems use the stdin/stdout contract (C++ has no reflection for a generic
// function harness). The solution is a full program; each case is [stdin, stdout]
// and the judge (cppJudge.js) compares stdout ignoring trailing whitespace.
const STARTER = `#include <bits/stdc++.h>
using namespace std;

int main() {
    // Read input from stdin and print the answer to stdout
    return 0;
}
`;

export const cppLessons = [
  {
    id: 'cpp-basics',
    title: 'C++ basics',
    theory: '# C++ basics\n\nWrite a complete program: read input with `cin` and print the answer with `cout`. Trailing spaces and newlines are ignored. Hidden tests run on the server.',
    problems: [
      {
        id: 'cpp-sum',
        title: 'Sum of numbers',
        statement: 'The first line holds n, the second holds n integers. Print their sum. Print 0 when n = 0.',
        language: 'cpp', difficulty: 'EASY', functionName: 'main', starterCode: STARTER, sampleCount: 1,
        cases: [
          ['3\n2 4 6\n', '12'],
          ['1\n5\n', '5'],
          ['0\n', '0'],
          ['4\n-3 3 10 0\n', '10'],
        ],
      },
      {
        id: 'cpp-max-of-three',
        title: 'Largest of three',
        statement: 'One line holds three integers. Print the largest.',
        language: 'cpp', difficulty: 'EASY', functionName: 'main', starterCode: STARTER, sampleCount: 1,
        cases: [
          ['1 2 3\n', '3'],
          ['9 1 1\n', '9'],
          ['-4 -2 -9\n', '-2'],
          ['5 5 2\n', '5'],
        ],
      },
      {
        id: 'cpp-is-even',
        title: 'Even number',
        statement: 'You are given one integer. Print YES if it is even and NO otherwise.',
        language: 'cpp', difficulty: 'EASY', functionName: 'main', starterCode: STARTER, sampleCount: 1,
        cases: [
          ['4\n', 'YES'],
          ['7\n', 'NO'],
          ['0\n', 'YES'],
          ['-2\n', 'YES'],
        ],
      },
      {
        id: 'cpp-reverse-word',
        title: 'Reverse a word',
        statement: 'You are given one word. Print its characters in reverse order.',
        language: 'cpp', difficulty: 'EASY', functionName: 'main', starterCode: STARTER, sampleCount: 1,
        cases: [
          ['hello\n', 'olleh'],
          ['ab\n', 'ba'],
          ['WorldOfCodes\n', 'sedoCfOdlroW'],
          ['x\n', 'x'],
        ],
      },
      {
        id: 'cpp-factorial',
        title: 'Factorial',
        statement: 'You are given an integer n (0 ≤ n ≤ 12). Print n! (its factorial).',
        language: 'cpp', difficulty: 'MEDIUM', functionName: 'main', starterCode: STARTER, sampleCount: 1,
        cases: [
          ['5\n', '120'],
          ['0\n', '1'],
          ['1\n', '1'],
          ['6\n', '720'],
        ],
      },
    ],
  },
];

// C++ problems use the stdin/stdout contract (C++ has no reflection for a generic
// function harness). The solution is a full program; each case is [stdin, stdout]
// and the judge (cppJudge.js) compares stdout ignoring trailing whitespace.
const STARTER = `#include <bits/stdc++.h>
using namespace std;

int main() {
    // Кірісті stdin-нен оқы, жауапты stdout-қа шығар
    return 0;
}
`;

export const cppLessons = [
  {
    id: 'cpp-basics',
    title: 'C++ негіздері',
    theory: '# C++ негіздері\n\nТолық бағдарлама жаз: кірісті `cin` арқылы оқып, жауапты `cout` арқылы шығар. Артық бос орын/жол еленбейді. Жасырын тесттер серверде орындалады.',
    problems: [
      {
        id: 'cpp-sum',
        title: 'Сандардың қосындысы',
        statement: 'Бірінші жолда n саны, екінші жолда n бүтін сан беріледі. Олардың қосындысын шығар. n = 0 болса, 0 шығар.',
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
        title: 'Үш санның үлкені',
        statement: 'Бір жолда үш бүтін сан беріледі. Ең үлкенін шығар.',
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
        title: 'Жұп сан',
        statement: 'Бір бүтін сан беріледі. Жұп болса YES, әйтпесе NO шығар.',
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
        title: 'Сөзді кері шығару',
        statement: 'Бір сөз беріледі. Таңбаларын кері ретпен шығар.',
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
        title: 'Факториал',
        statement: 'Бір бүтін сан n (0 ≤ n ≤ 12) беріледі. n! (факториалын) шығар.',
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

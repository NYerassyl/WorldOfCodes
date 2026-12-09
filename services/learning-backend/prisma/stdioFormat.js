// Codeforces/ICPC-style format for the practice bank. The authored problems
// (seedData*.js, learning-pack.json) keep their original function form; this
// layer turns each one into a whole-program problem when it is seeded: a
// statement with Input and Output sections, test cases as [stdin, stdout] and
// an empty editor. One problem can then be solved in Python, JavaScript, Java
// or C++. SQL problems are not listed here and stay query problems.
//
// `solution` is a reference Python program for the converted format; the seed
// tests run it against every converted case so the formats cannot drift.

const line = (values) => values.join(' ');
const list = ([values]) => `${values.length}\n${line(values)}\n`;
const one = ([value]) => `${value}\n`;
const text = ([value]) => `${value}\n`;
const plain = (expected) => String(expected);
const yesNo = (expected) => (expected ? 'YES' : 'NO');
const joined = (expected) => line(expected);
const pairs = (rows) => [String(rows.length), ...rows.map((row) => line(row))].join('\n');
// C++ cases are already stdin/stdout; make sure an empty second line is present.
const twoLines = (input) => (input.split('\n').length < 3 ? `${input}\n` : input);

const DOUBLE = {
  title: 'Double n',
  legend: 'Multiply an integer by two.',
  input: 'The only line contains an integer n (-10⁹ ≤ n ≤ 10⁹).',
  output: 'Print n multiplied by 2.',
  toInput: one, toOutput: plain,
  solution: 'print(int(input()) * 2)\n',
};
const AREA = {
  title: 'Rectangle area',
  legend: 'A rectangle has width w and height h. Find its area.',
  input: 'The only line contains two integers w and h (0 ≤ w, h ≤ 10⁴).',
  output: 'Print the area w · h.',
  toInput: ([w, h]) => `${w} ${h}\n`, toOutput: plain,
  solution: 'w, h = map(int, input().split())\nprint(w * h)\n',
};
const EVEN = {
  title: 'Even number',
  legend: 'Decide whether an integer is even.',
  input: 'The only line contains an integer n (-10⁹ ≤ n ≤ 10⁹).',
  output: 'Print YES if n is even and NO otherwise.',
  toInput: one, toOutput: yesNo,
  solution: 'print("YES" if int(input()) % 2 == 0 else "NO")\n',
};
const GRADE = {
  title: 'Grade',
  legend: 'A test score becomes a letter grade: A for 90 points or more, B for 75 or more, C for 60 or more and D otherwise.',
  input: 'The only line contains an integer score (0 ≤ score ≤ 100).',
  output: 'Print the letter grade.',
  toInput: one, toOutput: plain,
  solution: 's = int(input())\nprint("A" if s >= 90 else "B" if s >= 75 else "C" if s >= 60 else "D")\n',
};
const SUM_TO_N = {
  title: 'Sum from one to n',
  legend: 'Find the sum 1 + 2 + … + n.',
  input: 'The only line contains an integer n (0 ≤ n ≤ 10⁶).',
  output: 'Print the sum. For n = 0 the sum is 0.',
  toInput: one, toOutput: plain,
  solution: 'n = int(input())\nprint(n * (n + 1) // 2)\n',
};
const MULTIPLES = {
  title: 'Count multiples',
  legend: 'Count how many integers from 1 to n are divisible by k.',
  input: 'The only line contains two integers n and k (0 ≤ n ≤ 10⁹, 1 ≤ k ≤ 10⁹).',
  output: 'Print the count.',
  toInput: ([n, k]) => `${n} ${k}\n`, toOutput: plain,
  solution: 'n, k = map(int, input().split())\nprint(n // k)\n',
};
const GREETING = {
  title: 'Greeting',
  legend: 'Greet a person by name.',
  input: 'The only line contains the name: 0 to 50 Latin letters. The line may be empty.',
  output: 'Print Hello, then a space, the name and an exclamation mark, exactly as in the example.',
  toInput: text, toOutput: plain,
  solution: 'name = input()\nprint(f"Hello, {name}!")\n',
};
const MAX3 = {
  title: 'Largest of three',
  legend: 'Find the largest of three integers.',
  input: 'The only line contains three integers a, b and c (-10⁹ ≤ a, b, c ≤ 10⁹).',
  output: 'Print the largest of them.',
  toInput: ([a, b, c]) => `${a} ${b} ${c}\n`, toOutput: plain,
  solution: 'print(max(map(int, input().split())))\n',
};
const EDGES = {
  title: 'First and last',
  legend: 'Print the first and the last element of a sequence.',
  input: 'The first line contains n (1 ≤ n ≤ 1000). The second line contains n integers a₁, a₂, …, aₙ (-10⁹ ≤ aᵢ ≤ 10⁹).',
  output: 'Print a₁ and aₙ separated by a space. When n = 1, print the same element twice.',
  toInput: list, toOutput: joined,
  solution: 'input()\na = input().split()\nprint(a[0], a[-1])\n',
};
const UNIQUE = {
  title: 'Deduplicate',
  legend: 'Remove repeated values from a sequence, keeping the first occurrence of each value and the original order.',
  input: 'The first line contains n (0 ≤ n ≤ 1000). The second line contains n integers (-10⁹ ≤ aᵢ ≤ 10⁹); it is empty when n = 0.',
  output: 'Print the remaining values separated by spaces. When n = 0, print an empty line.',
  toInput: list, toOutput: joined,
  solution: 'input()\nseen = []\nfor x in input().split():\n    if x not in seen:\n        seen.append(x)\nprint(*seen)\n',
};
const UPPER = {
  title: 'Uppercase',
  legend: 'Convert a name to capital letters.',
  input: 'The only line contains a string of 0 to 100 Latin letters. The line may be empty.',
  output: 'Print the same string in uppercase.',
  toInput: text, toOutput: plain,
  solution: 'print(input().upper())\n',
};
const LENGTHS = {
  title: 'Word lengths',
  legend: 'Find the length of every word in a list.',
  input: 'The first line contains n (0 ≤ n ≤ 1000). The second line contains n words of lowercase Latin letters separated by single spaces; it is empty when n = 0.',
  output: 'Print the n lengths in the same order, separated by spaces.',
  toInput: list, toOutput: joined,
  solution: 'input()\nprint(*[len(word) for word in input().split()])\n',
};
const TWO_SUM = {
  title: 'Two Sum',
  legend: 'Find two different positions whose values add up to the target. Exactly one such pair exists.',
  input: 'The first line contains n and target (2 ≤ n ≤ 10⁵, -10⁹ ≤ target ≤ 10⁹). The second line contains n integers a₀, a₁, …, aₙ₋₁ (-10⁹ ≤ aᵢ ≤ 10⁹).',
  output: 'Print the two positions i and j (0-based, i < j) such that aᵢ + aⱼ = target.',
  toInput: ([values, target]) => `${values.length} ${target}\n${line(values)}\n`, toOutput: joined,
  solution: 'n, t = map(int, input().split())\na = list(map(int, input().split()))\nseen = {}\nfor j, x in enumerate(a):\n    if t - x in seen:\n        print(seen[t - x], j)\n        break\n    seen.setdefault(x, j)\n',
};
const BINARY_SEARCH = {
  title: 'Binary Search',
  legend: 'Find the position of a value in a sorted sequence of distinct integers.',
  input: 'The first line contains n and x (0 ≤ n ≤ 10⁵, -10⁹ ≤ x ≤ 10⁹). The second line contains n distinct integers in increasing order (-10⁹ ≤ aᵢ ≤ 10⁹); it is empty when n = 0.',
  output: 'Print the 0-based position of x, or -1 if x is not in the sequence.',
  toInput: ([values, x]) => `${values.length} ${x}\n${line(values)}\n`, toOutput: plain,
  solution: 'import bisect\nn, x = map(int, input().split())\na = list(map(int, input().split()))\ni = bisect.bisect_left(a, x)\nprint(i if i < n and a[i] == x else -1)\n',
};
const SORT = {
  title: 'Sort Numbers',
  legend: 'Sort a sequence of integers in ascending order.',
  input: 'The first line contains n (0 ≤ n ≤ 10⁵). The second line contains n integers (-10⁹ ≤ aᵢ ≤ 10⁹); it is empty when n = 0.',
  output: 'Print the numbers in ascending order, separated by spaces.',
  toInput: list, toOutput: joined,
  solution: 'input()\nprint(*sorted(map(int, input().split())))\n',
};
const BRACKETS = {
  title: 'Balanced Brackets',
  legend: 'A string of brackets is balanced when every opening bracket is closed by a bracket of the same type in the right order. The empty string is balanced.',
  input: 'The only line contains 0 to 10⁴ characters, each one of ( ) [ ] { }. The line may be empty.',
  output: 'Print YES if the string is balanced and NO otherwise.',
  toInput: text, toOutput: yesNo,
  solution: 's = input().strip()\npair = {")": "(", "]": "[", "}": "{"}\nstack = []\nok = True\nfor c in s:\n    if c in "([{":\n        stack.append(c)\n    elif not stack or stack.pop() != pair[c]:\n        ok = False\n        break\nprint("YES" if ok and not stack else "NO")\n',
};
const BALANCE = {
  legend: 'A cargo ledger records signed changes in weight. Find the smallest index whose entries strictly before it add up to the same value as the entries strictly after it. The entry at that index belongs to neither side, and an empty side adds up to zero.',
  input: 'The first line contains n (0 ≤ n ≤ 20000). The second line contains n integers c₀, …, cₙ₋₁ (-10⁶ ≤ cᵢ ≤ 10⁶); it is empty when n = 0.',
  output: 'Print the smallest such index (0-based), or -1 if there is none.',
  toInput: list, toOutput: plain,
  solution: 'input()\nc = list(map(int, input().split()))\ntotal = sum(c)\nleft = 0\nanswer = -1\nfor i, x in enumerate(c):\n    if left == total - left - x:\n        answer = i\n        break\n    left += x\nprint(answer)\n',
};
const BOOKINGS = {
  legend: 'Each workshop booking is an interval [start, end]. Merge the bookings into the sorted union of non-overlapping intervals. Overlapping or touching bookings merge (touching means the next start equals the current end), including zero-length bookings.',
  input: 'The first line contains n (0 ≤ n ≤ 5000). Each of the next n lines contains two integers start and end (-10⁶ ≤ start ≤ end ≤ 10⁶). Bookings may be unsorted and repeated.',
  output: 'Print m, the number of merged intervals. Then print m lines, each with the start and end of an interval, in increasing order.',
  toInput: ([rows]) => `${rows.length}\n${rows.map((row) => `${line(row)}\n`).join('')}`, toOutput: pairs,
  solution: 'import sys\ndata = sys.stdin.read().split()\nn = int(data[0])\nb = sorted((int(data[1 + 2 * i]), int(data[2 + 2 * i])) for i in range(n))\nout = []\nfor s, e in b:\n    if out and s <= out[-1][1]:\n        out[-1][1] = max(out[-1][1], e)\n    else:\n        out.append([s, e])\nprint(len(out))\nfor s, e in out:\n    print(s, e)\n',
};
const WINDOW = {
  legend: 'A courier chooses consecutive road segments, each with a nonnegative cost. Find the greatest number of consecutive segments whose total cost does not exceed the budget. Taking no segment is allowed, and zero-cost segments count toward the length.',
  input: 'The first line contains n and budget (0 ≤ n ≤ 20000, 0 ≤ budget ≤ 10⁹). The second line contains n integers c₀, …, cₙ₋₁ (0 ≤ cᵢ ≤ 10⁶); it is empty when n = 0.',
  output: 'Print the greatest number of consecutive segments.',
  toInput: ([costs, budget]) => `${costs.length} ${budget}\n${line(costs)}\n`, toOutput: plain,
  solution: 'n, budget = map(int, input().split())\nc = list(map(int, input().split()))\nbest = left = total = 0\nfor right, x in enumerate(c):\n    total += x\n    while total > budget:\n        total -= c[left]\n        left += 1\n    best = max(best, right - left + 1)\nprint(best)\n',
};
const RUNS = {
  legend: 'A sensor sends a lowercase letter on every tick. Replace each maximal run of equal consecutive letters by the letter and the run length, keeping the order of runs. Equal letters separated by another run stay separate.',
  input: 'The only line contains the signal: 0 to 5000 lowercase Latin letters. The line may be empty.',
  output: 'Print k, the number of runs. Then print k lines, each with a letter and its run length separated by a space.',
  toInput: text, toOutput: pairs,
  solution: 's = input().strip()\nruns = []\nfor ch in s:\n    if runs and runs[-1][0] == ch:\n        runs[-1][1] += 1\n    else:\n        runs.append([ch, 1])\nprint(len(runs))\nfor ch, k in runs:\n    print(ch, k)\n',
};
const PALINDROME = {
  legend: 'A label must read the same forward and backward. You may insert lowercase letters anywhere, but you cannot delete, replace or reorder the existing letters. Find the minimum number of letters to insert.',
  input: 'The only line contains the label: 0 to 300 lowercase Latin letters. The line may be empty.',
  output: 'Print the minimum number of inserted letters.',
  toInput: text, toOutput: plain,
  solution: 's = input().strip()\nn = len(s)\nif n == 0:\n    print(0)\nelse:\n    dp = [[0] * n for _ in range(n)]\n    for length in range(2, n + 1):\n        for i in range(n - length + 1):\n            j = i + length - 1\n            dp[i][j] = dp[i + 1][j - 1] if s[i] == s[j] else 1 + min(dp[i + 1][j], dp[i][j - 1])\n    print(dp[0][n - 1])\n',
};
const CAPACITY = {
  legend: 'Parcels must be shipped in the listed order. Each day ships the next consecutive parcels whose total weight is at most the capacity; a parcel cannot be split and empty days are allowed. Find the smallest integer capacity that ships every parcel within the given number of days.',
  input: 'The first line contains n and days (0 ≤ n ≤ 10000, 1 ≤ days ≤ 10000). The second line contains n integers w₀, …, wₙ₋₁ (1 ≤ wᵢ ≤ 10⁶); it is empty when n = 0.',
  output: 'Print the smallest capacity. When n = 0, print 0.',
  toInput: ([weights, days]) => `${weights.length} ${days}\n${line(weights)}\n`, toOutput: plain,
  solution: 'n, days = map(int, input().split())\nw = list(map(int, input().split()))\ndef fits(cap):\n    used, load = 1, 0\n    for x in w:\n        if load + x > cap:\n            used += 1\n            load = 0\n        load += x\n    return used <= days\nif not w:\n    print(0)\nelse:\n    lo, hi = max(w), sum(w)\n    while lo < hi:\n        mid = (lo + hi) // 2\n        if fits(mid):\n            hi = mid\n        else:\n            lo = mid + 1\n    print(lo)\n',
};
const MAZE = {
  legend: 'Move from the top-left cell to the bottom-right cell of a map using moves up, down, left and right. Dots are open cells and # cells are walls. During the whole route you may enter at most one wall cell through an emergency passage. Every move costs one, including the move into a broken wall.',
  input: 'The first line contains r and c (1 ≤ r, c ≤ 100). Each of the next r lines contains c characters, each . or #. The start and the destination are dots.',
  output: 'Print the minimum number of moves, or -1 if the destination cannot be reached.',
  toInput: ([rows]) => `${rows.length} ${rows[0].length}\n${rows.join('\n')}\n`, toOutput: plain,
  solution: 'from collections import deque\nr, c = map(int, input().split())\ng = [input().strip() for _ in range(r)]\ndist = {(0, 0, 0): 0}\nq = deque([(0, 0, 0)])\nanswer = -1\nwhile q:\n    y, x, used = q.popleft()\n    d = dist[(y, x, used)]\n    if (y, x) == (r - 1, c - 1):\n        answer = d\n        break\n    for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):\n        ny, nx = y + dy, x + dx\n        if 0 <= ny < r and 0 <= nx < c:\n            nu = used + (g[ny][nx] == "#")\n            if nu <= 1 and (ny, nx, nu) not in dist:\n                dist[(ny, nx, nu)] = d + 1\n                q.append((ny, nx, nu))\nprint(answer)\n',
};
const PIPELINE = {
  legend: 'Task i takes dᵢ time units. A dependency a b means task b may start only after task a finishes. Any number of ready tasks run in parallel from time zero. Find the earliest time when all tasks are finished. Repeated dependencies count once, and a task that depends on itself forms a cycle.',
  input: 'The first line contains n and m (0 ≤ n ≤ 20000, 0 ≤ m ≤ 40000). The second line contains n integers d₀, …, dₙ₋₁ (0 ≤ dᵢ ≤ 10⁶); it is empty when n = 0. Each of the next m lines contains two task numbers a and b (0 ≤ a, b < n).',
  output: 'Print the earliest time when all tasks are finished, or -1 if a dependency cycle makes it impossible. An empty build finishes at time 0.',
  toInput: ([durations, deps]) => `${durations.length} ${deps.length}\n${line(durations)}\n${deps.map((dep) => `${line(dep)}\n`).join('')}`, toOutput: plain,
  solution: 'import sys\nfrom collections import deque\ndata = sys.stdin.read().split()\nn, m = int(data[0]), int(data[1])\nd = [int(v) for v in data[2:2 + n]]\nrest = data[2 + n:]\nedges = set((int(rest[2 * i]), int(rest[2 * i + 1])) for i in range(m))\nadj = [[] for _ in range(n)]\nindeg = [0] * n\nfor a, b in edges:\n    adj[a].append(b)\n    indeg[b] += 1\nstart = [0] * n\nq = deque(i for i in range(n) if indeg[i] == 0)\ndone = 0\nfinish = 0\nwhile q:\n    u = q.popleft()\n    done += 1\n    end = start[u] + d[u]\n    finish = max(finish, end)\n    for v in adj[u]:\n        start[v] = max(start[v], end)\n        indeg[v] -= 1\n        if indeg[v] == 0:\n            q.append(v)\nprint(finish if done == n else -1)\n',
};
const COUPONS = {
  legend: 'Travel from city 0 to city n-1 along directed roads. You have at most two coupons; a coupon changes the price of one road you travel to floor(cost / 2). Coupons cannot be used on two consecutive roads: at least one full-price road must separate them.',
  input: 'The first line contains n and m (1 ≤ n ≤ 10000, 0 ≤ m ≤ 30000). Each of the next m lines contains a road: from, to and cost (0 ≤ from, to < n, 0 ≤ cost ≤ 10⁶). Parallel roads and zero-cost cycles are allowed.',
  output: 'Print the minimum total price, or -1 if city n-1 cannot be reached. When n = 1 the answer is 0.',
  toInput: ([n, roads]) => `${n} ${roads.length}\n${roads.map((road) => `${line(road)}\n`).join('')}`, toOutput: plain,
  solution: 'import sys, heapq\ndata = sys.stdin.read().split()\nn, m = int(data[0]), int(data[1])\nadj = [[] for _ in range(n)]\nfor i in range(m):\n    a, b, w = int(data[2 + 3 * i]), int(data[3 + 3 * i]), int(data[4 + 3 * i])\n    adj[a].append((b, w))\nINF = float("inf")\nbest = {}\nheap = [(0, 0, 0, 0)]\nanswer = -1\nwhile heap:\n    cost, u, used, last = heapq.heappop(heap)\n    if best.get((u, used, last), INF) < cost:\n        continue\n    if u == n - 1:\n        answer = cost\n        break\n    for v, w in adj[u]:\n        for state in ((cost + w, v, used, 0),) + (((cost + w // 2, v, used + 1, 1),) if used < 2 and not last else ()):\n            key = state[1:]\n            if state[0] < best.get(key, INF):\n                best[key] = state[0]\n                heapq.heappush(heap, state)\nprint(answer)\n',
};
const TOKENS = {
  legend: 'A training station gives tokens, each worth one of the given positive values, and you may take any number of tokens of every value. Find the minimum number of tokens that add up to exactly the target. Duplicate values do not limit the supply.',
  input: 'The first line contains k and target (0 ≤ k ≤ 30, 0 ≤ target ≤ 10000). The second line contains k integers v₁, …, vₖ (1 ≤ vᵢ ≤ 1000); it is empty when k = 0.',
  output: 'Print the minimum number of tokens, or -1 if the target cannot be reached. A target of 0 needs 0 tokens.',
  toInput: ([values, target]) => `${values.length} ${target}\n${line(values)}\n`, toOutput: plain,
  solution: 'k, t = map(int, input().split())\nv = sorted(set(map(int, input().split())))\nINF = float("inf")\ndp = [0] + [INF] * t\nfor s in range(1, t + 1):\n    for x in v:\n        if x > s:\n            break\n        if dp[s - x] + 1 < dp[s]:\n            dp[s] = dp[s - x] + 1\nprint(dp[t] if dp[t] < INF else -1)\n',
};
const JOBS = {
  legend: 'Complete every workshop job exactly once, in any order. If job j goes first, pay sⱼ. Moving directly from job i to job j costs tᵢⱼ. Nothing is paid after the last job. Find the smallest total cost; costs may be asymmetric.',
  input: 'The first line contains n (0 ≤ n ≤ 12). The second line contains n integers s₀, …, sₙ₋₁; it is empty when n = 0. Each of the next n lines contains n integers: line i holds tᵢ₀, …, tᵢₙ₋₁. All costs are integers from 0 to 10⁶, and tᵢᵢ = 0.',
  output: 'Print the smallest total cost. With no jobs, print 0.',
  toInput: ([start, table]) => `${start.length}\n${line(start)}\n${table.map((row) => `${line(row)}\n`).join('')}`, toOutput: plain,
  solution: 'import sys\ndata = sys.stdin.read().split()\nn = int(data[0])\nif n == 0:\n    print(0)\n    sys.exit()\ns = [int(v) for v in data[1:1 + n]]\nt = [[int(data[1 + n + i * n + j]) for j in range(n)] for i in range(n)]\nINF = float("inf")\nfull = 1 << n\ndp = [[INF] * n for _ in range(full)]\nfor j in range(n):\n    dp[1 << j][j] = s[j]\nfor mask in range(full):\n    row = dp[mask]\n    for i in range(n):\n        cur = row[i]\n        if cur == INF:\n            continue\n        for j in range(n):\n            if not mask >> j & 1:\n                nxt = mask | 1 << j\n                value = cur + t[i][j]\n                if value < dp[nxt][j]:\n                    dp[nxt][j] = value\nprint(min(dp[full - 1]))\n',
};
const FUSION = {
  legend: 'Capsules lie in a fixed row. Merging two adjacent capsules makes one capsule whose weight is their sum, and the merge costs that sum. Keep merging until at most one capsule remains. Find the minimum total cost; capsules that are not adjacent can never merge directly.',
  input: 'The first line contains n (0 ≤ n ≤ 80). The second line contains n integers w₁, …, wₙ (0 ≤ wᵢ ≤ 10000); it is empty when n = 0.',
  output: 'Print the minimum total cost. A row of zero or one capsules costs 0.',
  toInput: list, toOutput: plain,
  solution: 'input()\nw = list(map(int, input().split()))\nn = len(w)\npre = [0]\nfor x in w:\n    pre.append(pre[-1] + x)\ndp = [[0] * n for _ in range(n)]\nfor length in range(2, n + 1):\n    for i in range(n - length + 1):\n        j = i + length - 1\n        dp[i][j] = min(dp[i][k] + dp[k + 1][j] for k in range(i, j)) + pre[j + 1] - pre[i]\nprint(dp[0][n - 1] if n else 0)\n',
};
const SUM = {
  title: 'Sum of numbers',
  legend: 'Add up a list of integers.',
  input: 'The first line contains n (0 ≤ n ≤ 1000). The second line contains n integers (-10⁶ ≤ aᵢ ≤ 10⁶); it is empty when n = 0.',
  output: 'Print their sum. When n = 0, print 0.',
  toInput: list, toOutput: plain, fixInput: twoLines,
  solution: 'input()\nprint(sum(map(int, input().split())))\n',
};
const REVERSE = {
  title: 'Reverse a string',
  legend: 'Write a string backwards.',
  input: 'The only line contains a string of 0 to 100 Latin letters. The line may be empty.',
  output: 'Print the string reversed.',
  toInput: text, toOutput: plain,
  solution: 'print(input().strip()[::-1])\n',
};
const VOWELS = {
  title: 'Count vowels',
  legend: 'Count the vowels a, e, i, o and u in a word.',
  input: 'The only line contains a string of 0 to 100 lowercase Latin letters.',
  output: 'Print the number of vowels.',
  toInput: text, toOutput: plain,
  solution: 'print(sum(ch in "aeiou" for ch in input()))\n',
};
const FACTORIAL = {
  title: 'Factorial',
  legend: 'Compute n factorial: n! = 1 · 2 · … · n, and 0! = 1.',
  input: 'The only line contains an integer n (0 ≤ n ≤ 12).',
  output: 'Print n!.',
  solution: 'import math\nprint(math.factorial(int(input())))\n',
};

/** Problem id → its whole-program format. */
export const STDIO_FORMATS = {
  'py-double': DOUBLE,
  'py-area': AREA,
  'py-even': EVEN,
  'py-grade': GRADE,
  'py-sum': SUM_TO_N,
  'py-multiples': MULTIPLES,
  'py-greet': GREETING,
  'py-max3': MAX3,
  'py-edges': EDGES,
  'py-unique': UNIQUE,
  'py-uppercase': UPPER,
  'py-lengths': LENGTHS,
  'algo-two-sum': TWO_SUM,
  'algo-binary-search': BINARY_SEARCH,
  'algo-sort': SORT,
  'algo-brackets': BRACKETS,
  'pack-balance': BALANCE,
  'pack-bookings': BOOKINGS,
  'pack-window': WINDOW,
  'pack-runs': RUNS,
  'pack-palindrome': PALINDROME,
  'pack-capacity': CAPACITY,
  'pack-maze': MAZE,
  'pack-pipeline': PIPELINE,
  'pack-discount': COUPONS,
  'pack-tokens': TOKENS,
  'pack-jobs': JOBS,
  'pack-fusion': FUSION,
  'js-sum-array': SUM,
  'js-is-even': EVEN,
  'js-reverse-string': REVERSE,
  'js-max-of-three': MAX3,
  'js-count-vowels': VOWELS,
  'java-sum-array': SUM,
  'java-is-even': EVEN,
  'java-reverse-string': REVERSE,
  'java-max-of-three': MAX3,
  'java-count-vowels': VOWELS,
  'cpp-sum': SUM,
  'cpp-max-of-three': MAX3,
  'cpp-is-even': EVEN,
  'cpp-reverse-word': REVERSE,
  'cpp-factorial': FACTORIAL,
};

/** Statement text with Codeforces-style sections; the site splits on the headers. */
export function composeStatement(format) {
  return [format.legend, `## Input\n${format.input}`, `## Output\n${format.output}`, ...(format.note ? [`## Note\n${format.note}`] : [])].join('\n\n');
}

/**
 * The seeded form of a problem. Cases of problems that were already whole
 * programs (C++) stay as they are, apart from `fixInput`.
 */
export function toStdio(problem) {
  const format = STDIO_FORMATS[problem.id];
  if (!format) return problem;
  const alreadyStdio = typeof problem.cases[0]?.[0] === 'string';
  const cases = problem.cases.map(([args, expected]) =>
    alreadyStdio
      ? [format.fixInput ? format.fixInput(args) : args, String(expected)]
      : [format.toInput(args), format.toOutput(expected)],
  );
  return {
    ...problem,
    title: format.title ?? problem.title,
    statement: composeStatement(format),
    functionName: '',
    starterCode: '',
    cases,
  };
}

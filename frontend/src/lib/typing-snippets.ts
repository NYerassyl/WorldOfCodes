/**
 * Code to type in the Typing Lab, by language. Short, idiomatic, original
 * pieces; Go keeps gofmt tabs, everything else uses spaces. The Python pool
 * also gets the server's copy exercises, which still award XP once.
 */
export type TypingLanguage = { id: string; name: string; color: string };

export const TYPING_LANGUAGES: TypingLanguage[] = [
  { id: "python", name: "Python", color: "#4fa3ff" },
  { id: "javascript", name: "JavaScript", color: "#ffd23f" },
  { id: "typescript", name: "TypeScript", color: "#5b9dff" },
  { id: "java", name: "Java", color: "#ff4f6d" },
  { id: "cpp", name: "C++", color: "#2fe0c0" },
  { id: "csharp", name: "C#", color: "#b77dff" },
  { id: "go", name: "Go", color: "#36d1dc" },
  { id: "rust", name: "Rust", color: "#e8803a" },
  { id: "sql", name: "SQL", color: "#8be36b" },
  { id: "html", name: "HTML", color: "#ff7043" },
  { id: "css", name: "CSS", color: "#8c7cff" },
];

export const SNIPPETS: Record<string, string[]> = {
  python: [
    "def is_palindrome(text):\n    cleaned = [c.lower() for c in text if c.isalnum()]\n    return cleaned == cleaned[::-1]",
    "from collections import Counter\n\ndef top_words(text, k=3):\n    words = text.lower().split()\n    return Counter(words).most_common(k)",
    "def binary_search(items, target):\n    lo, hi = 0, len(items) - 1\n    while lo <= hi:\n        mid = (lo + hi) // 2\n        if items[mid] == target:\n            return mid\n        if items[mid] < target:\n            lo = mid + 1\n        else:\n            hi = mid - 1\n    return -1",
    "class Stack:\n    def __init__(self):\n        self.items = []\n\n    def push(self, item):\n        self.items.append(item)\n\n    def pop(self):\n        return self.items.pop()",
    "n = int(input())\nscores = list(map(int, input().split()))\nbest = max(scores)\nprint(best, scores.count(best))",
    "for number in range(1, 16):\n    if number % 15 == 0:\n        print(\"FizzBuzz\")\n    elif number % 3 == 0:\n        print(\"Fizz\")\n    elif number % 5 == 0:\n        print(\"Buzz\")\n    else:\n        print(number)",
    "with open(\"notes.txt\", encoding=\"utf-8\") as file:\n    lines = [line.strip() for line in file if line.strip()]\nprint(f\"{len(lines)} notes\")",
  ],
  javascript: [
    "const sum = (numbers) => numbers.reduce((total, n) => total + n, 0);\nconsole.log(sum([3, 5, 8]));",
    "function debounce(fn, wait) {\n  let timer;\n  return (...args) => {\n    clearTimeout(timer);\n    timer = setTimeout(() => fn(...args), wait);\n  };\n}",
    "async function loadUser(id) {\n  const response = await fetch(`/api/users/${id}`);\n  if (!response.ok) throw new Error(\"User not found\");\n  return response.json();\n}",
    "const counts = {};\nfor (const word of text.split(\" \")) {\n  counts[word] = (counts[word] ?? 0) + 1;\n}",
    "class Timer {\n  constructor() {\n    this.start = Date.now();\n  }\n\n  elapsed() {\n    return Date.now() - this.start;\n  }\n}",
    "const unique = [...new Set(items)].sort((a, b) => a - b);\nconst evens = unique.filter((n) => n % 2 === 0);\nconsole.log(evens.join(\", \"));",
  ],
  typescript: [
    "interface Player {\n  id: string;\n  name: string;\n  rating: number;\n}\n\nconst best = (players: Player[]) => players.sort((a, b) => b.rating - a.rating)[0];",
    "type Result<T> = { ok: true; value: T } | { ok: false; error: string };\n\nfunction parseAge(input: string): Result<number> {\n  const age = Number(input);\n  return Number.isInteger(age) ? { ok: true, value: age } : { ok: false, error: \"Not a number\" };\n}",
    "function groupBy<T, K extends string>(items: T[], key: (item: T) => K) {\n  const groups = {} as Record<K, T[]>;\n  for (const item of items) (groups[key(item)] ??= []).push(item);\n  return groups;\n}",
    "enum Level {\n  Easy = 1,\n  Medium,\n  Hard,\n}\n\nconst label = (level: Level): string => Level[level];",
  ],
  java: [
    "public class Main {\n    public static void main(String[] args) {\n        System.out.println(\"Hello, WorldOfCodes!\");\n    }\n}",
    "int[] numbers = {5, 3, 9, 1};\nArrays.sort(numbers);\nfor (int n : numbers) {\n    System.out.print(n + \" \");\n}",
    "Map<String, Integer> stock = new HashMap<>();\nstock.put(\"apple\", 12);\nstock.merge(\"apple\", 3, Integer::sum);\nSystem.out.println(stock.get(\"apple\"));",
    "static long factorial(int n) {\n    long result = 1;\n    for (int i = 2; i <= n; i++) {\n        result *= i;\n    }\n    return result;\n}",
    "record Point(int x, int y) {\n    double distance(Point other) {\n        return Math.hypot(x - other.x, y - other.y);\n    }\n}",
    "List<String> names = List.of(\"Ada\", \"Linus\", \"Grace\");\nString joined = names.stream()\n    .filter(name -> name.length() > 3)\n    .map(String::toUpperCase)\n    .collect(Collectors.joining(\", \"));",
  ],
  cpp: [
    "#include <iostream>\nusing namespace std;\n\nint main() {\n    int a, b;\n    cin >> a >> b;\n    cout << a + b << endl;\n    return 0;\n}",
    "vector<int> values = {4, 1, 3};\nsort(values.begin(), values.end());\nfor (int v : values) cout << v << ' ';",
    "long long gcd(long long a, long long b) {\n    while (b != 0) {\n        long long r = a % b;\n        a = b;\n        b = r;\n    }\n    return a;\n}",
    "map<string, int> freq;\nstring word;\nwhile (cin >> word) {\n    freq[word]++;\n}",
    "struct Edge {\n    int to;\n    int weight;\n};\n\nvector<vector<Edge>> graph(n);\ngraph[u].push_back({v, w});",
  ],
  csharp: [
    "using System;\n\nclass Program\n{\n    static void Main()\n    {\n        Console.WriteLine(\"Hello, WorldOfCodes!\");\n    }\n}",
    "var scores = new List<int> { 70, 95, 88 };\nvar average = scores.Average();\nConsole.WriteLine($\"Average: {average:F1}\");",
    "static bool IsPrime(int n)\n{\n    if (n < 2) return false;\n    for (int i = 2; i * i <= n; i++)\n        if (n % i == 0) return false;\n    return true;\n}",
    "public record Player(string Name, int Rating);\n\nvar top = players.Where(p => p.Rating > 1500).OrderByDescending(p => p.Rating).ToList();",
  ],
  go: [
    "package main\n\nimport \"fmt\"\n\nfunc main() {\n\tfmt.Println(\"Hello, WorldOfCodes!\")\n}",
    "func sum(numbers []int) int {\n\ttotal := 0\n\tfor _, n := range numbers {\n\t\ttotal += n\n\t}\n\treturn total\n}",
    "type Player struct {\n\tName   string\n\tRating int\n}\n\nfunc (p Player) String() string {\n\treturn fmt.Sprintf(\"%s (%d)\", p.Name, p.Rating)\n}",
    "value, err := strconv.Atoi(input)\nif err != nil {\n\treturn fmt.Errorf(\"bad number: %w\", err)\n}",
  ],
  rust: [
    "fn main() {\n    let name = \"WorldOfCodes\";\n    println!(\"Hello, {}!\", name);\n}",
    "fn largest(values: &[i32]) -> Option<i32> {\n    values.iter().copied().max()\n}",
    "let words: Vec<&str> = text.split_whitespace().collect();\nlet longest = words.iter().max_by_key(|w| w.len());",
    "struct Counter {\n    count: u32,\n}\n\nimpl Counter {\n    fn tick(&mut self) {\n        self.count += 1;\n    }\n}",
  ],
  sql: [
    "SELECT name, rating\nFROM players\nWHERE rating >= 1500\nORDER BY rating DESC\nLIMIT 10;",
    "SELECT c.name, COUNT(r.id) AS attempts\nFROM clubs AS c\nLEFT JOIN results AS r ON r.club_id = c.id\nGROUP BY c.name\nHAVING COUNT(r.id) > 1;",
    "UPDATE accounts\nSET balance = balance - 50\nWHERE id = 7;",
    "CREATE TABLE lessons (\n  id SERIAL PRIMARY KEY,\n  title TEXT NOT NULL,\n  level INTEGER DEFAULT 1\n);",
  ],
  html: [
    "<!doctype html>\n<html lang=\"en\">\n  <head>\n    <meta charset=\"utf-8\">\n    <title>My page</title>\n  </head>\n  <body>\n    <h1>Hello!</h1>\n  </body>\n</html>",
    "<form action=\"/subscribe\" method=\"post\">\n  <label for=\"email\">Email</label>\n  <input id=\"email\" name=\"email\" type=\"email\" required>\n  <button type=\"submit\">Subscribe</button>\n</form>",
    "<ul class=\"menu\">\n  <li><a href=\"/learn\">Learn</a></li>\n  <li><a href=\"/play\">Play</a></li>\n</ul>",
  ],
  css: [
    ".card {\n  display: grid;\n  gap: 12px;\n  padding: 20px;\n  border-radius: 16px;\n}",
    ".button:hover {\n  background: #ff6b2c;\n  transform: translateY(-2px);\n}",
    "@media (max-width: 600px) {\n  .grid {\n    grid-template-columns: 1fr;\n  }\n}",
  ],
};

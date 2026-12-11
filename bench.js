// node bench.js [--json] — median ms per workload. Each run's printed output is checked against the first
// run's, so an "optimization" that changes behaviour shows up as MISMATCH instead of a speedup.
const tokenize = require('./src/tokenize')
const parse = require('./src/parse')
const interpret = require('./src/interpret')
const toJs = require('./src/transpile')

const range = n => Array.from({ length: n }, (_, i) => i)

// A large program touching every construct; each block uses fresh names so it also runs.
const big = range(1500).map(i => [
  '# block ' + i,
  'himo f' + i + '(a, b):',
  '  kun a > b ngan dire buwa: balik a - b * 2 / 1 tapos',
  '  kundire: balik [a, b, "s' + i + '"] ++ [a % 3, -b ^ 2] tapos',
  'tapos tapos',
  'x' + i + ' = f' + i + '(' + i + ', 2.5) tapos',
  'yakan x' + i + ' == waray o tuod tapos',
].join('\n')).join('\n')

const nums = '[' + range(4000).map(i => i - 2000).join(', ') + ']'
const programs = {
  fib: 'himo fib(n): kun n < 2: balik n tapos tapos balik fib(n - 1) + fib(n - 2) tapos tapos yakan fib(22) tapos',
  lists: 'himo sq(x): balik x * x tapos tapos himo pos(x): balik x > 0 ngan x % 2 == 0 tapos tapos ' +
    'himo add(a, b): balik a + b tapos tapos xs = ' + nums + ' tapos ' +
    range(5).map(i => 'r' + i + ' = xs => sq -> pos >> add tapos yakan r' + i + ' tapos').join(' '),
  strings: 'himo tag(s, i): balik "<" + s * 2 + ">" tapos tapos himo join(a, b): balik a + "," + b tapos tapos ' +
    'parts = split("' + range(3000).map(i => 'w' + (i % 97)).join(',') + '", ",") tapos ' +
    'himo csv(s): balik split(s, ",") tapos tapos yakan (parts => tag >> join) |> csv tapos',
  closures: 'himo compose(f, g): himo h(x): balik g(f(x)) tapos tapos balik h tapos tapos ' +
    'himo inc(x): balik x + 1 tapos tapos himo dbl(x): balik x * 2 tapos tapos ' +
    'himo loop(n, acc): kun n == 0: balik acc tapos tapos balik loop(n - 1, compose(inc, dbl)(acc) % 1000) tapos tapos ' +
    'himo many(n): kun n == 0: balik 0 tapos tapos balik many(n - 1) + loop(40, n) tapos tapos yakan many(300) tapos',
  e2e: big,
}

const capture = fn => {
  const out = [], log = console.log
  console.log = x => out.push(x)
  try { fn() } finally { console.log = log }
  return JSON.stringify(out)
}

const bigTokens = tokenize(big), bigAst = parse(bigTokens)
const workloads = {
  tokenize: () => tokenize(big).length,
  parse: () => parse(bigTokens).length,
  transpile: () => toJs(bigAst).length,
  ...Object.fromEntries(Object.entries(programs).map(([k, src]) => [k, () => capture(() => interpret(parse(tokenize(src))))])),
}

const median = xs => xs.sort((a, b) => a - b)[xs.length >> 1]
const results = {}
for (const [name, fn] of Object.entries(workloads)) {
  const want = String(fn())
  for (let i = 0; i < 5; i++) fn() // warm-up
  const times = []
  const deadline = performance.now() + 1500
  while (times.length < 15 || (times.length < 200 && performance.now() < deadline)) {
    const t = performance.now()
    const got = String(fn())
    times.push(performance.now() - t)
    if (got !== want) { console.error('MISMATCH in ' + name); process.exit(2) }
  }
  results[name] = { ms: +median(times).toFixed(3), runs: times.length, out: want.length > 60 ? want.slice(0, 60) + '…' : want }
}

if (process.argv.includes('--json')) console.log(JSON.stringify(results))
else {
  for (const [name, r] of Object.entries(results)) console.log(name.padEnd(10), String(r.ms).padStart(9) + ' ms', ' ' + r.out)
  console.log('total'.padEnd(10), Object.values(results).reduce((s, r) => s + r.ms, 0).toFixed(3).padStart(9) + ' ms')
}

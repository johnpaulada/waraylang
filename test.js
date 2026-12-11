// node test.js — no framework. Each case runs a program and compares everything it prints.
const { inspect } = require('util')
const { run, transpile } = require('./src')

const capture = fn => {
  const out = [], log = console.log
  console.log = (...a) => out.push(a.map(x => typeof x === 'string' ? x : inspect(x)).join(' '))
  try { fn(out) } catch (e) { out.push('THROW ' + e) } finally { console.log = log }
  return out.join(' | ')
}
const interp = src => capture(() => run(src))
const tx = src => capture(out => out.push(transpile(src)))
const runJs = src => capture(() => new Function(transpile(src))())

const cases = [
  // tokenizer
  ['decimal', interp, 'yakan 1.5 + 1 tapos', '2.5'],
  ['no-space =', interp, 'x=5 tapos yakan x tapos', '5'],
  ['no-space >', interp, 'yakan 3>1 tapos', 'tuod'],
  ['division', interp, 'yakan 6 / 2 tapos', '3'],
  ['**', interp, 'yakan 2 ** 3 tapos', '8'],
  ['single quotes', interp, "yakan 'hi' tapos", "THROW \"Dafuq is this doing here: '\" sa may linya: 1."],
  ['unterminated', interp, 'yakan "hi tapos', 'THROW "Unterminated string." sa may linya: 1.'],
  ['lone !', interp, 'yakan !tuod tapos', 'THROW "Dafuq is this doing here: !" sa may linya: 1.'],
  ['brace', interp, 'yakan {1} tapos', 'THROW "Dafuq is this doing here: {" sa may linya: 1.'],
  ['prototype name', interp, 'constructor = 5 tapos yakan constructor tapos', '5'],
  // parser
  ['unary minus', interp, 'yakan -5 tapos', '-5'],
  ['unary not', interp, 'yakan dire tuod tapos', 'buwa'],
  ['double unary', interp, 'yakan - -1 tapos', '1'],
  ['not of call', interp, 'himo f(x): balik x tapos tapos yakan dire f(tuod) tapos', 'buwa'],
  ['^ right-assoc', interp, 'yakan 2 ^ 3 ^ 2 tapos', '512'],
  ['chained =', interp, 'a = b = 5 tapos yakan a tapos yakan b tapos', '5 | 5'],
  ['bad = target', interp, '5 = 3 tapos', 'THROW "Sayop nga pag-gamit." sa may linya: 1.'],
  ['missing expr', interp, 'yakan tapos', 'THROW "Waray expression" sa may linya: 1.'],
  ['missing )', interp, 'yakan (1 + 2 tapos', 'THROW "May kulang nga ")"" sa may linya: 1.'],
  ['missing call )', interp, 'yakan f(1 tapos', 'THROW "May kulang nga ")"" sa may linya: 1.'],
  ['top-level balik', interp, 'balik 1 tapos', 'THROW "Waray hirimuon nga babalikan" sa may linya: 1.'],
  ['kun only', interp, 'kun tuod: yakan 1 tapos yakan 2 tapos tapos yakan 3 tapos', '1 | 2 | 3'],
  ['kundire', interp, 'kun buwa: yakan 1 tapos kundire: yakan 2 tapos tapos', '2'],
  ['kundire binds outer kun', interp, 'kun buwa: kun tuod: yakan 1 tapos tapos kundire: yakan 2 tapos tapos', '2'],
  ['old double-tapos kundire rejected', interp, 'kun buwa: yakan 1 tapos tapos kundire: yakan 2 tapos tapos', 'THROW "Waray expression" sa may linya: 1.'],
  // interpreter
  ['bool return in kun', interp, 'himo pos(n): balik n > 0 tapos tapos kun pos(3): yakan "yes" tapos tapos', 'yes'],
  ['bool return with ngan', interp, 'himo pos(n): balik n > 0 tapos tapos yakan pos(3) ngan tuod tapos', 'tuod'],
  ['var arg', interp, 'x = 5 tapos himo d(n): balik n * 2 tapos tapos yakan d(x) tapos', '10'],
  ['var copy', interp, 'x = 5 tapos y = x tapos yakan y + 1 tapos', '6'],
  ['kun on variable', interp, 'b = tuod tapos kun b: yakan "ok" tapos tapos', 'ok'],
  ['balik stops kun', interp, 'himo f(n): kun n > 1: balik 1 tapos yakan "after" tapos tapos balik 2 tapos tapos yakan f(5) tapos', '1'],
  ['nested kun balik', interp, 'himo f(n): kun tuod: kun tuod: balik 1 tapos tapos tapos balik 2 tapos tapos yakan f(5) tapos', '1'],
  ['balik evaluated once', interp, 'himo g(n): yakan "g" tapos balik n tapos tapos himo h(n): kun tuod: balik g(n) tapos tapos tapos yakan h(3) tapos', 'g | 3'],
  ['map sees globals', interp, 'himo d(n): balik n * 2 tapos tapos himo f(n): balik d(n) tapos tapos yakan [1,2] => f tapos', '[ 2, 4 ]'],
  ['pipe sees globals', interp, 'himo d(n): balik n * 2 tapos tapos himo f(n): balik d(n) tapos tapos yakan 3 |> f tapos', '6'],
  ['recursion with local', interp, 'himo f(n): y = n tapos kun n > 0: balik f(n - 1) tapos tapos balik y tapos tapos yakan f(3) tapos', '0'],
  ['reduce', interp, 'himo add(a, b): balik a + b tapos tapos yakan [1,2,3] >> add tapos', '6'],
  ['reduce empty', interp, 'himo add(a, b): balik a + b tapos tapos yakan [] >> add tapos', 'May sayop ka ha linya 1: Sayop nga pag-gamit.'],
  ['waray + 1', interp, 'yakan waray + 1 tapos', 'May sayop ka ha linya 1: Sayop nga pag-dugang.'],
  ['list through pipe', interp, 'himo f(l): balik l tapos tapos yakan [1,2] |> f tapos', '[ 1, 2 ]'],
  ['missing param', interp, 'x = 99 tapos himo f(x): balik x tapos tapos yakan f() tapos', 'waray'],
  ['error prefix once', interp, 'yakan 1 + (2 - "a") tapos', 'May sayop ka ha linya 1: Dire pwede mag-iban dire numero.'],
  ['call returned fn', interp, 'himo g(y): balik y tapos tapos himo f(): balik g tapos tapos yakan f()(3) tapos', '3'],
  ['filter', interp, 'himo pos(n): balik n > 0 tapos tapos yakan [-1, 2, 3] -> pos tapos', '[ 2, 3 ]'],
  ['map of bools', interp, 'himo pos(n): balik n > 0 tapos tapos yakan [1, -2] => pos tapos', "[ 'tuod', 'buwa' ]"],
  ['redeclare errors', interp, 'x = 1 tapos x = 2 tapos', 'May sayop ka ha linya 1: Mayda na "x".'],
  ['shadow global in fn', interp, 'y = 1 tapos himo f(n): y = n tapos balik y tapos tapos yakan f(7) tapos yakan y tapos', '7 | 1'],
  ['concat', interp, 'yakan [1] ++ [2] tapos', '[ 1, 2 ]'],
  ['string repeat', interp, 'yakan "ab" * 2 tapos', 'abab'],
  ['undeclared variable', interp, 'yakan nope tapos', 'May sayop ka ha linya 1: Waray butang nga an ngaran "nope"'],
  ['variable set to waray', interp, 'x = waray tapos yakan x tapos', 'waray'],
  ['undeclared call has line', interp, '\n\nyakan foo() tapos', 'May sayop ka ha linya 3: Waray butang nga an ngaran "foo"'],
  ['not callable', interp, 'x = 1 tapos yakan x() tapos', 'May sayop ka ha linya 1: Diri hirimuon it "x"'],
  ['ngan short-circuits', interp, 'himo f(): yakan "called" tapos balik tuod tapos tapos yakan buwa ngan f() tapos', 'buwa'],
  ['o short-circuits', interp, 'himo f(): yakan "called" tapos balik tuod tapos tapos yakan tuod o f() tapos', 'tuod'],
  ['ngan type-checks', interp, 'yakan tuod ngan 1 tapos', 'May sayop ka ha linya 1: Sayop.'],
  ['kun needs boolean', interp, 'kun 1: yakan 1 tapos tapos', 'May sayop ka ha linya 1: Sayop.'],
  ['split global', interp, 'yakan split("a,b", ",") tapos', "[ 'a', 'b' ]"],
  ['split result is a list', interp, 'yakan split("a,b", ",") ++ ["c"] tapos', "[ 'a', 'b', 'c' ]"],
  ['split can be shadowed', interp, 'himo split(x): balik 1 tapos tapos yakan split(5) tapos', '1'],
  ['duplicate params', interp, 'himo f(a, a): balik a tapos tapos', 'THROW "Doble nga ngaran: a" sa may linya: 1.'],
  ['missing tapos reports its own line', interp, 'yakan 1\nyakan 2 tapos', 'THROW "May kulang nga "tapos"." sa may linya: 1.'],
  ['unterminated string start line', interp, 'yakan "abc\n\n tapos', 'THROW "Unterminated string." sa may linya: 1.'],
  ['BOM and nbsp are whitespace', interp, '\uFEFFyakan\u00A01 tapos', '1'],
  ['multi-line call error line', interp, 'x = 1 tapos\nyakan x(\n1\n) tapos', 'May sayop ka ha linya 2: Diri hirimuon it "x"'],
  ['non-name not callable', interp, 'yakan (1)(2) tapos', 'May sayop ka ha linya 1: Diri hirimuon.'],
  ['global bad args', interp, 'yakan split(1, ",") tapos', 'May sayop ka ha linya 1: Sayop nga pag-gamit han "split".'],
  ['negative repeat', interp, 'yakan "a" * -1 tapos', 'May sayop ka ha linya 1: Sayop nga pag multiply.'],
  ['stack overflow', interp, 'himo f(n): balik f(n + 1) tapos tapos yakan f(0) tapos', 'May sayop ka ha linya 1: Sobra kadamo nga tawag (stack overflow).'],
  ['callback gets the list', interp, 'himo f(x, i, a): balik a ++ [9] tapos tapos yakan [1] => f tapos', '[ [ 1, 9 ] ]'],
  ['display function', interp, 'himo f(): balik 1 tapos tapos yakan f tapos', '<hirimuon>'],
  // transpiler: exact output
  ['tx all statements', tx, 'yakan 1 tapos yakan 2 tapos', 'console.log(1);\nconsole.log(2);'],
  ['tx quoting', tx, 'yakan "a" + "b" tapos', 'console.log("a" + "b");'],
  ['tx sample', tx, 'yakan 2 * 2 tapos', 'console.log(2 * 2);'],
  ['tx waray', tx, 'yakan waray tapos', 'console.log(null);'],
  ['tx nested', tx, 'yakan 1 + 2 * 3 tapos', 'console.log(1 + (2 * 3));'],
  ['tx group', tx, 'yakan (1 + 2) * 3 tapos', 'console.log((1 + 2) * 3);'],
  ['tx double unary', tx, 'yakan - -2 tapos', 'console.log(-(-2));'],
  ['tx unary base of ^', tx, 'yakan -2 ^ 2 tapos', 'console.log((-2) ** 2);'],
  ['tx string repeat', tx, 'yakan "a" * 3 tapos', 'const $star = (a, b) => typeof a === "string" ? a.repeat(b) : typeof b === "string" ? b.repeat(a) : a * b;\nconsole.log($star("a", 3));'],
  ['tx reserved name', tx, 'class = 1 tapos yakan class tapos', 'let class$;\nclass$ = 1;\nconsole.log(class$);'],
  ['tx function', tx, 'himo f(a): kun a: balik 1 tapos kundire: balik 2 tapos tapos tapos', 'let f;\nf = function f(a = null) {\n  if (a) {\n    return 1;\n  } else {\n    return 2;\n  }\n  return null;\n};'],
  ['tx 5 => f is valid JS', tx, 'yakan 5 => f tapos', 'console.log((5).map(f));'],
  ['tx split', tx, 'yakan split("a,b", ",") tapos', 'const split = (str, splitter) => str.split(splitter);\nconsole.log(split("a,b", ","));'],
]

// Known gap (see transpile.js): inside a himo, a local (variable or himo) that shadows an outer name hides it
// from the start of the body in JS, while the interpreter still sees the outer one until the local is bound.
// Programs that print only numbers and strings (JS and Waray print booleans and waray differently):
// the transpiled JS must print exactly what the interpreter prints.
const equivalent = [
  'himo fact(n): kun n < 2: balik 1 tapos kundire: balik n * fact(n - 1) tapos tapos tapos yakan fact(5) tapos',
  'himo sq(x): balik x * x tapos tapos himo pos(x): balik x > 1 tapos tapos himo add(a, b): balik a + b tapos tapos yakan [1,2,3] => sq -> pos >> add tapos',
  'yakan "ab" * 2 + "c" tapos',
  'yakan 2 ^ 3 ^ 2 - -1 tapos yakan -2 ^ 2 tapos yakan (1 + 2) * 3 % 4 tapos yakan 7 / 2 tapos',
  'a = b = 5 tapos y = 1 tapos himo f(n): y = n tapos balik y tapos tapos yakan a + b tapos yakan f(7) tapos yakan y tapos',
  'himo join(a, b): balik a + b tapos tapos yakan split("a,b,c", ",") ++ ["d"] >> join tapos',
  'class = 3 tapos himo new(x): balik x + class tapos tapos yakan new(4) tapos',
  'himo f(n): y = n tapos kun n > 0: balik f(n - 1) tapos tapos balik y tapos tapos yakan f(3) tapos',
  'himo mk(): balik sq tapos tapos himo sq(x): balik x * x tapos tapos yakan 3 |> mk() tapos',
  'kun tuod: himo g(): balik 1 tapos tapos tapos yakan g() tapos',
  'himo h(x): balik x tapos tapos himo add(a, b): balik a + b tapos tapos yakan [5] ++ ([1, 0, 2] -> h) >> add tapos',
  'himo f(a, b): kun b == waray: balik a tapos tapos balik a + b tapos tapos yakan f(1) tapos yakan f(1, 2) tapos',
  'x = 1 tapos kun x > 0: y = 2 tapos kundire: y = 3 tapos tapos yakan [x, y] tapos',
  'yakan split("a,b", ",") tapos himo split(x): balik 1 tapos tapos yakan split(2) tapos',
  'kun buwa: himo split(x): balik 1 tapos tapos tapos yakan split("a,b", ",") tapos',
  'himo f(a): "use strict" tapos balik a tapos tapos yakan f(1) tapos',
  'class = 1 tapos class_ = 2 tapos yakan class + class_ tapos',
  'himo id(x): balik x tapos tapos yakan ((h = id) |> h)(5) tapos',
  'himo f(x, i, a): balik a tapos tapos yakan [[1], [2]] => f tapos',
]
equivalent.forEach((src, i) => cases.push([`js == interpreter #${i + 1}`, runJs, src, interp(src)]))

let fail = 0
for (const [name, mode, src, want] of cases) {
  const got = mode(src)
  if (got === want) continue
  fail++
  console.log(`FAIL ${name}\n  want: ${JSON.stringify(want)}\n  got:  ${JSON.stringify(got)}`)
}
console.log(`${cases.length - fail}/${cases.length} passed`)
process.exitCode = fail ? 1 : 0

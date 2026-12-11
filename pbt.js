// node pbt.js — property-based tests (fast-check). PBT_RUNS=n for more cases, PBT_SEED=s to replay a failure.
// Programs are generated as small abstract trees and rendered to Waray source, so failures shrink to minimal programs.
const fc = require('fast-check')
const { inspect } = require('util')
const cur = { tokenize: require('./src/tokenize'), parse: require('./src/parse'), interpret: require('./src/interpret'), toJs: require('./src/transpile') }
// ponytail: reference/ is the pre-optimization implementation, kept only as the oracle for property 1.
// Delete it (and that property) once the optimized code is the accepted reference.
const ref = { tokenize: require('./reference/src/tokenize'), parse: require('./reference/src/parse'), interpret: require('./reference/src/interpret'), toJs: require('./reference/src/transpile') }

const RUNS = +process.env.PBT_RUNS || 1000
const params = { numRuns: RUNS, ...(process.env.PBT_SEED ? { seed: +process.env.PBT_SEED } : {}) }

// ---- running and observing ----------------------------------------------------------------------------------

const attempt = fn => { try { return 'OK ' + fn() } catch (e) { return 'THROW ' + (e instanceof Error ? e.constructor.name + ': ' + e.message : String(e)) } }
const captured = fn => {
  const out = [], log = console.log
  console.log = (...xs) => out.push(xs.map(x => typeof x === 'string' ? x : inspect(x)).join(' '))
  let result
  try { result = attempt(fn) } finally { console.log = log }
  // What prints before a stack overflow, and which line it blames, depends on JS frame sizes; only "it overflowed" is stable.
  if (out.some(l => l.includes('stack overflow'))) return 'STACK OVERFLOW'
  return out.join('\n') + '\n=> ' + result
}
const interpreted = (impl, src) => captured(() => impl.interpret(impl.parse(impl.tokenize(src))))
const tokensOf = (impl, src) => attempt(() => JSON.stringify(impl.tokenize(src).map(t => [String(t.type), t.lexeme, t.literal, t.line])))
const astOf = (impl, src) => attempt(() => JSON.stringify(impl.parse(impl.tokenize(src)), (k, v) => typeof v === 'symbol' ? String(v) : typeof v === 'function' ? undefined : v))
const transpiledOf = (impl, src) => attempt(() => impl.toJs(impl.parse(impl.tokenize(src))))
const runJs = js => captured(() => new Function(js)())

// ---- generators ---------------------------------------------------------------------------------------------

const NAMES = ['a', 'b', 'x', 'f', 'g', 'n', 'split', 'constructor']
const ANY_OPS = ['+', '-', '*', '/', '%', '^', '**', '<', '>', '<=', '>=', '==', '!=', 'ngan', 'o', '++', '=>', '->', '>>', '|>']

// Any program, including ill-typed ones, runtime errors, recursion and redeclarations.
const anyProgram = fc.letrec(tie => ({
  expr: fc.oneof({ depthSize: 'small', withCrossShrink: true },
    fc.oneof(fc.integer({ min: -9, max: 99 }).map(String), fc.constantFrom('2.5', '"s"', '""', 'tuod', 'buwa', 'waray'), fc.constantFrom(...NAMES)),
    fc.tuple(tie('expr'), fc.constantFrom(...ANY_OPS), tie('expr')).map(([a, op, b]) => a + ' ' + op + ' ' + b),
    fc.tuple(fc.constantFrom('-', 'dire '), tie('expr')).map(([op, a]) => op + a),
    tie('expr').map(a => '(' + a + ')'),
    fc.array(tie('expr'), { maxLength: 3 }).map(xs => '[' + xs.join(', ') + ']'),
    fc.tuple(fc.constantFrom(...NAMES), fc.array(tie('expr'), { maxLength: 3 })).map(([f, xs]) => f + '(' + xs.join(', ') + ')'),
    fc.tuple(fc.constantFrom(...NAMES), tie('expr')).map(([v, a]) => v + ' = ' + a)),
  stmt: fc.oneof({ depthSize: 'small', withCrossShrink: true },
    tie('expr').map(e => 'yakan ' + e + ' tapos'),
    tie('expr').map(e => e + ' tapos'),
    tie('expr').map(e => 'balik ' + e + ' tapos'),
    fc.tuple(tie('expr'), tie('body'), fc.option(tie('body'))).map(([c, t, e]) => 'kun ' + c + ': ' + t + (e ? ' kundire: ' + e : '') + ' tapos'),
    fc.tuple(fc.constantFrom(...NAMES), fc.subarray(['n', 'x', 'a']), tie('body')).map(([f, ps, b]) => 'himo ' + f + '(' + ps.join(', ') + '): ' + b + ' tapos')),
  body: fc.tuple(fc.array(tie('stmt'), { minLength: 1, maxLength: 3 }), fc.constantFrom(' ', '\n')).map(([ss, sep]) => ss.join(sep)),
})).body

// Raw token soup: exercises tokenizer and parser error paths.
const SOUP = ['yakan', 'tapos', 'kun', 'kundire', 'himo', 'balik', ':', '(', ')', '[', ']', ',', '=', '==', '=>', '+', '++', '->', '>>', '|>',
  '"x"', '"open', '1', '2.5', '1.', 'x', 'kunx', 'taposs', 'o1', '!', '!=', '|', '{', '#c\n', '\n', '\r\n', "'q'", '\u00A0', '\uFEFF', 'waray', 'é']
const tokenSoup = fc.tuple(fc.array(fc.constantFrom(...SOUP), { maxLength: 30 }), fc.constantFrom(' ', '')).map(([ts, sep]) => ts.join(sep))
const anySource = fc.oneof(anyProgram, tokenSoup)

// Well-typed numeric expressions over abstract variable and function indices, resolved at render time.
const NUM_OPS = ['+', '-', '*', '/', '%', '^']
const numExpr = fc.letrec(tie => ({
  e: fc.oneof({ depthSize: 'small', withCrossShrink: true },
    fc.record({ k: fc.constant('lit'), v: fc.integer({ min: -20, max: 20 }) }),
    fc.record({ k: fc.constant('var'), i: fc.nat() }),
    fc.record({ k: fc.constant('neg'), a: tie('e') }),
    fc.record({ k: fc.constant('bin'), op: fc.constantFrom(...NUM_OPS), a: tie('e'), b: tie('e') }),
    fc.record({ k: fc.constant('call'), f: fc.nat(), a: tie('e'), b: tie('e') })),
})).e
const render = (e, vars, fns) => {
  switch (e.k) {
    case 'lit': return e.v < 0 ? '(' + e.v + ')' : String(e.v)
    case 'var': return vars.length ? vars[e.i % vars.length] : '1'
    case 'neg': return '-(' + render(e.a, vars, fns) + ')'
    case 'bin': return '(' + render(e.a, vars, fns) + ' ' + e.op + ' ' + render(e.b, vars, fns) + ')'
    case 'call': return fns.length ? fns[e.f % fns.length] + '(' + render(e.a, vars, fns) + ', ' + render(e.b, vars, fns) + ')' : render(e.a, vars, fns)
  }
}
const CMP = ['<', '>', '<=', '>=', '==', '!=']
// Programs that only print numbers and lists of numbers, never shadow a name and never recurse:
// exactly the subset where the transpiled JS must print what the interpreter prints.
const numericProgram = fc.array(fc.oneof(
  fc.record({ k: fc.constant('let'), e: numExpr }),
  fc.record({ k: fc.constant('print'), e: numExpr }),
  fc.record({ k: fc.constant('fn'), e: numExpr }),
  fc.record({ k: fc.constant('pred'), op: fc.constantFrom(...CMP), a: numExpr, b: numExpr }),
  fc.record({ k: fc.constant('kun'), op: fc.constantFrom(...CMP), a: numExpr, b: numExpr, t: numExpr, f: numExpr }),
  fc.record({ k: fc.constant('map'), xs: fc.array(numExpr, { maxLength: 4 }), f: fc.nat() }),
  fc.record({ k: fc.constant('filter'), xs: fc.array(numExpr, { maxLength: 4 }), f: fc.nat() }),
  fc.record({ k: fc.constant('reduce'), xs: fc.array(numExpr, { minLength: 1, maxLength: 4 }), f: fc.nat() }),
  // Bounded recursion and repeated calls: from a function's second call on the interpreter runs compiled
  // closures with fused fast paths (n - 1, n < 1, guard blocks), so these reach code the other shapes don't.
  fc.record({ k: fc.constant('rec'), step: numExpr, n: fc.integer({ min: 0, max: 6 }), lit: fc.integer({ min: 0, max: 3 }), init: numExpr }),
  fc.record({ k: fc.constant('twice'), f: fc.nat(), a: numExpr, b: numExpr, c: numExpr }),
), { minLength: 1, maxLength: 8 }).map(stmts => {
  const vars = [], fns = [], preds = [], out = []
  const list = xs => '[' + xs.map(x => render(x, vars, fns)).join(', ') + ']'
  for (const s of stmts) {
    switch (s.k) {
      case 'let': out.push('v' + vars.length + ' = ' + render(s.e, vars, fns) + ' tapos'); vars.push('v' + vars.length); break
      case 'print': out.push('yakan ' + render(s.e, vars, fns) + ' tapos'); break
      case 'fn': out.push('himo f' + fns.length + '(p, q): balik ' + render(s.e, [...vars, 'p', 'q'], fns) + ' tapos tapos'); fns.push('f' + fns.length); break
      case 'pred': out.push('himo h' + preds.length + '(p, q): balik ' + render(s.a, [...vars, 'p', 'q'], fns) + ' ' + s.op + ' ' + render(s.b, [...vars, 'p', 'q'], fns) + ' tapos tapos'); preds.push('h' + preds.length); break
      case 'kun': out.push('kun ' + render(s.a, vars, fns) + ' ' + s.op + ' ' + render(s.b, vars, fns) + ': yakan ' + render(s.t, vars, fns) + ' tapos kundire: yakan ' + render(s.f, vars, fns) + ' tapos tapos'); break
      case 'map': if (fns.length) out.push('yakan ' + list(s.xs) + ' => ' + fns[s.f % fns.length] + ' tapos'); break
      case 'filter': if (preds.length) out.push('yakan ' + list(s.xs) + ' -> ' + preds[s.f % preds.length] + ' tapos'); break
      case 'reduce': if (fns.length) out.push('yakan ' + list(s.xs) + ' >> ' + fns[s.f % fns.length] + ' tapos'); break
      case 'rec': {
        const r = 'r' + out.length, body = render(s.step, [...vars, 'n', 'acc'], fns)
        out.push('himo ' + r + '(n, acc): kun n < ' + s.lit + ': balik acc tapos tapos balik ' + r + '(n - 1, ' + body + ') tapos tapos')
        out.push('yakan ' + r + '(' + s.n + ', ' + render(s.init, vars, fns) + ') tapos')
        break // not added to fns: a random call could pass an unbounded n (e.g. 0 ^ -1 = Infinity) and recurse forever
      }
      case 'twice': if (fns.length) { const f = fns[s.f % fns.length]; out.push('yakan ' + f + '(' + render(s.a, vars, fns) + ', ' + render(s.b, vars, fns) + ') - ' + f + '(' + render(s.c, vars, fns) + ', 2) tapos') } break
    }
  }
  return out.join('\n')
})

// Pure literal expressions with every numeric/comparison precedence level, as a tree.
const PREC = { '==': 1, '!=': 1, '<': 2, '>': 2, '<=': 2, '>=': 2, '+': 3, '-': 3, '*': 4, '/': 4, '%': 4, '^': 5, '**': 5 }
const opExpr = fc.letrec(tie => ({
  // Weighted towards operators so most cases mix several precedence levels, not just a lone literal.
  e: fc.oneof({ depthSize: 'medium', withCrossShrink: true },
    { weight: 2, arbitrary: fc.record({ k: fc.constant('lit'), v: fc.integer({ min: 0, max: 9 }) }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant('neg'), a: tie('e') }) },
    { weight: 4, arbitrary: fc.record({ k: fc.constant('bin'), op: fc.constantFrom(...Object.keys(PREC)), a: tie('e'), b: tie('e') }) }),
})).e
const fullParens = e => e.k === 'lit' ? String(e.v) : e.k === 'neg' ? '-(' + fullParens(e.a) + ')' : '(' + fullParens(e.a) + ' ' + e.op + ' ' + fullParens(e.b) + ')'
// Only the parentheses Waray's grammar needs: ^/** bind right, the rest bind left, unary minus binds tightest.
const minParens = e => {
  if (e.k === 'lit') return String(e.v)
  if (e.k === 'neg') return '-' + (e.a.k === 'bin' ? '(' + minParens(e.a) + ')' : minParens(e.a))
  const p = PREC[e.op], right = p === 5
  const side = (c, isLeft) => {
    if (c.k !== 'bin') return minParens(c)
    const q = PREC[c.op]
    return q < p || (q === p && (right ? isLeft : !isLeft)) ? '(' + minParens(c) + ')' : minParens(c)
  }
  return side(e.a, true) + ' ' + e.op + ' ' + side(e.b, false)
}

// ---- properties ---------------------------------------------------------------------------------------------

const properties = {
  // Oracle: the optimized pipeline is observably identical to the original, stage by stage.
  'optimized == reference (tokens, AST, output, transpile)': fc.property(anySource, src => {
    for (const [stage, f] of [['tokens', tokensOf], ['ast', astOf], ['interpret', interpreted], ['transpile', transpiledOf]]) {
      const want = f(ref, src), got = f(cur, src)
      if (want !== got) throw new Error(stage + ' differs\n  reference: ' + want.slice(0, 400) + '\n  optimized: ' + got.slice(0, 400))
    }
  }),
  // Metamorphic: on well-typed numeric programs the transpiled JS prints exactly what the interpreter prints.
  'interpret(p) == run(transpile(p)) on numeric programs': fc.property(numericProgram, src => {
    const interp = interpreted(cur, src), js = transpiledOf(cur, src)
    if (!js.startsWith('OK ')) throw new Error('transpile failed: ' + js)
    const ran = runJs(js.slice(3))
    if (interp.replace(/\n=> .*$/, '') !== ran.replace(/\n=> .*$/, '')) throw new Error('interpreter:\n' + interp + '\njs:\n' + ran)
  }),
  // Roundtrip through the grammar: printing with only the needed parentheses parses back to the same meaning.
  'minimal parentheses == full parentheses': fc.property(opExpr, e => {
    const a = interpreted(cur, 'yakan ' + minParens(e) + ' tapos'), b = interpreted(cur, 'yakan ' + fullParens(e) + ' tapos')
    if (a !== b) throw new Error(minParens(e) + ' -> ' + a + '\n' + fullParens(e) + ' -> ' + b)
  }),
  // Module-level state (parser, walker, compiled-function caches) must not leak from one run into the next,
  // even when the earlier run failed; and the same AST interpreted twice behaves the same.
  'running A first never changes what B prints': fc.property(anySource, fc.oneof(anyProgram, numericProgram), (a, b) => {
    const alone = interpreted(cur, b)
    interpreted(cur, a); transpiledOf(cur, a)
    const after = interpreted(cur, b)
    if (alone !== after) throw new Error('B alone:\n' + alone + '\nB after A:\n' + after)
    let ast
    try { ast = cur.parse(cur.tokenize(b)) } catch { return }
    const once = captured(() => cur.interpret(ast)), twice = captured(() => cur.interpret(ast))
    if (once !== twice) throw new Error('same AST, second run differs:\n' + once + '\n---\n' + twice)
  }),
  // run() may be re-entered (e.g. from a console.log hook) without disturbing the run in progress.
  're-entrant run behaves like the reference': fc.property(anyProgram, fc.oneof(anyProgram, numericProgram), (a, b) => {
    const nested = impl => captured(() => {
      const log = console.log
      let fired = false
      console.log = (...xs) => { log(...xs); if (!fired) { fired = true; console.log = log; impl.interpret(impl.parse(impl.tokenize(b))); console.log = log } }
      try { return impl.interpret(impl.parse(impl.tokenize(a))) } finally { console.log = log }
    })
    const want = nested(ref), got = nested(cur)
    if (want !== got) throw new Error('reference:\n' + want + '\noptimized:\n' + got)
  }),
  // Errors stay Waray errors: run() returns 0/-1 or throws a message string, never a raw JS exception.
  'errors are always Waray messages': fc.property(anySource, src => {
    for (const r of [interpreted(cur, src), transpiledOf(cur, src)]) {
      if (/THROW [A-Za-z]*Error: /.test(r)) throw new Error('raw JS error escaped: ' + r)
    }
  }),
}

let failed = 0
for (const [name, prop] of Object.entries(properties)) {
  const t = performance.now()
  const res = fc.check(prop, params)
  if (res.failed) { failed++; console.log('FAIL ' + name + '\n' + fc.defaultReportMessage(res) + '\n') }
  else console.log('ok   ' + name + ' (' + res.numRuns + ' runs, ' + Math.round(performance.now() - t) + ' ms)')
}
console.log(failed ? failed + ' propert' + (failed > 1 ? 'ies' : 'y') + ' failed' : 'all properties hold')
process.exitCode = failed ? 1 : 0

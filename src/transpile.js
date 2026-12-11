const { UNARY, BINARY, LITERAL, VARIABLE, GROUP, CALL, LIST } = require('./ExpressionTypes')
const { PRINT_STMT, EXPR_STMT, IF_STMT, FN_STMT, RETURN_STMT } = require('./StatementTypes')
const {
  MINUS, PLUS, STAR, STAR_STAR, CARET, SLASH, MODULO, EQUAL, LESS, GREATER, BANG_EQUAL, EQUAL_EQUAL,
  LESS_EQUAL, GREATER_EQUAL, NOT, AND, OR, PIPE, MAP, REDUCE, FILTER, PLUS_PLUS
} = require('./TokenTypes')
const globals = require('./global')

// Syntax tree -> JS source. Pure: nothing is evaluated here.
// ponytail: the output uses JS values (true/null, not tuod/waray), JS truthiness in `kun`, and has no
// runtime type errors (e.g. "a" - 1 is NaN). The interpreter stays the reference for Waray semantics.

const JS_OPS = {
  [PLUS]: '+', [MINUS]: '-', [SLASH]: '/', [MODULO]: '%', [STAR_STAR]: '**', [CARET]: '**',
  [LESS]: '<', [GREATER]: '>', [LESS_EQUAL]: '<=', [GREATER_EQUAL]: '>=',
  [EQUAL_EQUAL]: '===', [BANG_EQUAL]: '!==', [AND]: '&&', [OR]: '||'
}

// Waray-only helpers, emitted at the top of the output only when used ($ can't start a Waray name).
const HELPERS = {
  $star: 'const $star = (a, b) => typeof a === "string" ? a.repeat(b) : typeof b === "string" ? b.repeat(a) : a * b;',
  $filter: 'const $filter = (l, f) => l.filter((...a) => f(...a) === true);',
  $pipe: 'const $pipe = (x, f) => f(x);'
}

// "$" can't appear in a Waray name, so the renamed identifier can't collide with a user's.
const JS_RESERVED = new Set(('break case catch class const continue debugger default delete do else enum export extends ' +
  'false finally for function if implements import in instanceof interface let new null package private protected ' +
  'public return static super switch this throw true try typeof var void while with yield await arguments eval ' +
  'undefined NaN Infinity console globalThis').split(' '))
const jsName = id => JS_RESERVED.has(id) ? id + '$' : id

const NUMERIC_OPS = new Set([MINUS, SLASH, MODULO, STAR_STAR, CARET])

// Statically a number? "No" is always safe: `*` then falls back to $star.
const isNumeric = node =>
  node.type === LITERAL ? typeof node.value === 'number' :
  node.type === GROUP ? isNumeric(node.value) :
  node.type === UNARY ? node.value.type === MINUS :
  node.type === BINARY ? NUMERIC_OPS.has(node.value.type) || ([STAR, PLUS].includes(node.value.type) && isNumeric(node.left) && isNumeric(node.right)) :
  false

// Every name assigned in a body, including inside `kun` branches and nested expressions, but not inside nested `himo`.
const walkExpr = (node, visit) => {
  if (!node || typeof node !== 'object' || !node.type) return
  visit(node)
  if (node.type === BINARY) { walkExpr(node.left, visit); walkExpr(node.right, visit) }
  if (node.type === UNARY) walkExpr(node.right, visit)
  if (node.type === GROUP) walkExpr(node.value, visit)
  if (node.type === CALL) { walkExpr(node.value, visit); node.args.forEach(arg => walkExpr(arg, visit)) }
  if (node.type === LIST) node.value.forEach(item => walkExpr(item, visit))
}
const walkBody = (statements, onExpr, onFn) => statements.forEach(statement => {
  if (statement.type === FN_STMT) return onFn(statement)
  if (statement.type === IF_STMT) {
    walkExpr(statement.value, onExpr)
    walkBody(statement.left, onExpr, onFn)
    walkBody(statement.right || [], onExpr, onFn)
    return
  }
  walkExpr(statement.value, onExpr)
})

const hasAssignment = node => {
  let found = false
  walkExpr(node, n => { if (n.type === BINARY && n.value.type === EQUAL) found = true })
  return found
}

const indent = lines => lines.join('\n').replace(/^/gm, '  ')
const block = lines => lines.length ? `{\n${indent(lines)}\n}` : '{}'

const transpile = statements => {
  const usedHelpers = new Set()
  const helper = name => (usedHelpers.add(name), name)

  // Compound expressions are parenthesised when nested, so Waray precedence always survives.
  const sub = node => node.type === GROUP ? sub(node.value) : node.type === BINARY || node.type === UNARY ? `(${expr(node)})` : expr(node)
  // A member access needs a safe receiver: 5.map is a SyntaxError, (5).map is not.
  const receiver = node => [VARIABLE, CALL, LIST].includes(node.type) ? expr(node) : `(${expr(node)})`

  const binary = node => {
    const { left, right } = node, type = node.value.type
    if (type === EQUAL) return `${jsName(left.value.literal)} = ${sub(right)}`
    if (type === STAR) {
      return isNumeric(left) && isNumeric(right) ? `${sub(left)} * ${sub(right)}` : `${helper('$star')}(${expr(left)}, ${expr(right)})`
    }
    // f(x) reads f before x; only safe when x can't (re)assign f, otherwise keep Waray's left-then-right order.
    if (type === PIPE) return right.type === VARIABLE && !hasAssignment(left) ? `${expr(right)}(${expr(left)})` : `${helper('$pipe')}(${expr(left)}, ${expr(right)})`
    if (type === MAP) return `${receiver(left)}.map(${expr(right)})`
    if (type === REDUCE) return `${receiver(left)}.reduce(${expr(right)})`
    if (type === FILTER) return `${helper('$filter')}(${expr(left)}, ${expr(right)})`
    if (type === PLUS_PLUS) return `${receiver(left)}.concat(${expr(right)})`
    if (type in JS_OPS) return `${sub(left)} ${JS_OPS[type]} ${sub(right)}`
    throw `"Sayop nga operasyon" sa may linya: ${node.value.line}.`
  }

  const expressions = {
    [LITERAL]: node => typeof node.value === 'string' || node.value === null ? JSON.stringify(node.value) : String(node.value),
    [VARIABLE]: node => jsName(node.value.literal),
    [GROUP]: node => expr(node.value),
    [LIST]: node => `[${node.value.map(expr).join(', ')}]`,
    [CALL]: node => `${[VARIABLE, CALL].includes(node.value.type) ? expr(node.value) : `(${expr(node.value)})`}(${node.args.map(expr).join(', ')})`,
    [UNARY]: node => `${node.value.type === NOT ? '!' : '-'}${sub(node.right)}`,
    [BINARY]: binary
  }
  const expr = node => expressions[node.type](node)

  const statementEmitters = {
    [PRINT_STMT]: s => `console.log(${expr(s.value)});`,
    // A bare string statement is parenthesised so it can never become a "use strict" directive.
    [EXPR_STMT]: s => s.value.type === LITERAL ? `(${expr(s.value)});` : `${expr(s.value)};`,
    [RETURN_STMT]: s => `return ${expr(s.value)};`,
    [IF_STMT]: s => `if (${expr(s.value)}) ${block(s.left.map(statement))}` + (s.right ? ` else ${block(s.right.map(statement))}` : ''),
    // A himo binds its name when it runs (not hoisted), as in the interpreter.
    // Missing args and a missing `balik` are waray (null).
    [FN_STMT]: s => {
      const params = s.params.map(p => p.literal), name = jsName(s.value.literal)
      return `${name} = function ${name}(${params.map(p => `${jsName(p)} = null`).join(', ')}) ${block([...body(s.body, params), ...(s.body.at(-1)?.type === RETURN_STMT ? [] : ['return null;'])])};`
    }
  }
  const statement = s => statementEmitters[s.type](s)

  // A program or function body: one `let` for every name it assigns or defines with himo, minus params.
  // At the top level a name that is also a global starts out as that global, so it works until it is redefined.
  // ponytail: reading an outer name *before* binding a same-named local (variable or himo) gives undefined here (hoisted let),
  // while the interpreter reads the outer value. Needs flow analysis; add it if real programs hit it.
  const declared = (statements, params = []) => {
    const assigned = new Set()
    walkBody(statements, node => {
      if (node.type === BINARY && node.value.type === EQUAL) assigned.add(node.left.value.literal)
    }, fn => assigned.add(fn.value.literal))
    return [...assigned].filter(n => !params.includes(n))
  }
  const body = (statements, params, isTop = false) => {
    const vars = declared(statements, params)
      .map(n => isTop && Object.hasOwn(globals, n) ? `${jsName(n)} = ${globals[n].toString()}` : jsName(n))
    return [...(vars.length ? [`let ${vars.join(', ')};`] : []), ...statements.map(statement)]
  }

  const program = body(statements, [], true)

  // Globals from global.js, defined only when referenced and not declared by the program itself.
  const top = declared(statements), referenced = new Set()
  const collectRefs = list => walkBody(list, node => node.type === VARIABLE && referenced.add(node.value.literal), fn => collectRefs(fn.body))
  collectRefs(statements)
  const globalDefs = Object.keys(globals)
    .filter(name => referenced.has(name) && !top.includes(name))
    .map(name => `const ${jsName(name)} = ${globals[name].toString()};`)

  return [...[...usedHelpers].map(name => HELPERS[name]), ...globalDefs, ...program].join('\n')
}

module.exports = transpile

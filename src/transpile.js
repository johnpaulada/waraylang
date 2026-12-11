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

// Spaced, so an operator is appended to the output in one go.
const JS_OPS = {
  [PLUS]: ' + ', [MINUS]: ' - ', [SLASH]: ' / ', [MODULO]: ' % ', [STAR_STAR]: ' ** ', [CARET]: ' ** ',
  [LESS]: ' < ', [GREATER]: ' > ', [LESS_EQUAL]: ' <= ', [GREATER_EQUAL]: ' >= ',
  [EQUAL_EQUAL]: ' === ', [BANG_EQUAL]: ' !== ', [AND]: ' && ', [OR]: ' || '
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
const GLOBAL_NAMES = new Set(Object.keys(globals))

// Pre-check that skips hashing for most names: a name can only be in one of the sets above if some word
// there has the same (capped) length and first letter. False positives just fall through to Set.has.
const shapeOf = id => (Math.min(id.length, 15) << 7) | (id.charCodeAt(0) & 127)
const shapes = words => {
  const table = new Uint8Array(16 << 7)
  for (const w of words) table[shapeOf(w)] = 1
  return table
}
const RESERVED_SHAPES = shapes(JS_RESERVED), GLOBAL_SHAPES = shapes(GLOBAL_NAMES)
const jsName = id => RESERVED_SHAPES[shapeOf(id)] === 1 && JS_RESERVED.has(id) ? id + '$' : id
// Also cheaper than Object.hasOwn(globals, id), which has to internalize a non-constant key on every call.
const isGlobal = id => GLOBAL_SHAPES[shapeOf(id)] === 1 && GLOBAL_NAMES.has(id)

const NUMERIC_OPS = new Set([MINUS, SLASH, MODULO, STAR_STAR, CARET])

// Statically a number? "No" is always safe: `*` then falls back to $star.
// The right operand is checked first: in a left-nested chain (x * y * z) it is a leaf, so this answers without
// recursing down the whole chain.
const isNumeric = node =>
  node.type === LITERAL ? typeof node.value === 'number' :
  node.type === GROUP ? isNumeric(node.value) :
  node.type === UNARY ? node.value.type === MINUS :
  node.type === BINARY ? NUMERIC_OPS.has(node.value.type) || ([STAR, PLUS].includes(node.value.type) && isNumeric(node.right) && isNumeric(node.left)) :
  false

// Does the expression contain an assignment anywhere? Stops at the first one found. It loops into the left
// operand (and single children), so a long left-nested chain such as x |> f |> g costs no stack depth.
const hasAssignment = node => {
  for (;;) {
    switch (node.type) {
      case BINARY:
        if (node.value.type === EQUAL || hasAssignment(node.right)) return true
        node = node.left
        continue
      case UNARY: node = node.right; continue
      case GROUP: node = node.value; continue
      case CALL:
        if (node.args.some(hasAssignment)) return true
        node = node.value
        continue
      case LIST: return node.value.some(hasAssignment)
      default: return false
    }
  }
}

// Per-call state, reset by transpile() (it is not re-entrant: nothing in it calls back out).
// The emitters live at module level, so they are created once instead of on every call.
let usedHelpers = null

// Every global name read or assigned anywhere (nested himo included), recorded as expressions are emitted.
let referenced = null
const reference = name => { if (isGlobal(name)) referenced.add(name) }
// Names assigned in the body being emitted (not inside nested himo), in first-seen order; set by body().
let assigned = null
let topNames = null

// Every emitter takes the output so far (out), appends its own code in output order and returns the result.
// Threading the string through arguments keeps it in locals instead of a shared variable, and nested
// expressions are never built as separate strings that their parents then concatenate again.

// Compound expressions are parenthesised when nested, so Waray precedence always survives.
const sub = (node, out) => {
  while (node.type === GROUP) node = node.value
  // Straight to binary(): skips expr's switch for the most common nested node.
  return node.type === BINARY ? binary(node, out + '(') + ')' : node.type === UNARY ? expr(node, out + '(') + ')' : expr(node, out)
}
const list = (nodes, out) => {
  for (let i = 0; i < nodes.length; i++) out = expr(nodes[i], i ? out + ', ' : out)
  return out
}
// Left-nested chains of calls, e.g. x * y * z -> $star($star(x, y), z) or xs => f => g -> xs.map(f).map(g),
// are emitted by a loop down the left spine instead of recursion, so a long chain costs no stack depth.
// Each link writes its prefix (helper name, receiver paren, ...) on the way down and its suffix (the right
// operand and closing paren) on the way back up; this keeps the recursive version's output and emit order.
const STAR_CALL = 1, FILTER_CALL = 2, PIPE_HELPER = 3, PIPE_CALL = 4, MAP_CALL = 5, REDUCE_CALL = 6, CONCAT_CALL = 7

// The link kind of a node, 0 if it is not one: STAR is a link only when it needs $star, PIPE has two forms.
const linkKind = node => {
  if (node.type !== BINARY) return 0
  switch (node.value.type) {
    case STAR: return isNumeric(node.left) && isNumeric(node.right) ? 0 : STAR_CALL
    case FILTER: return FILTER_CALL
    // f(x) reads f before x; only safe when x can't (re)assign f, otherwise keep Waray's left-then-right order.
    case PIPE: return node.right.type === VARIABLE && !hasAssignment(node.left) ? PIPE_CALL : PIPE_HELPER
    case MAP: return MAP_CALL
    case REDUCE: return REDUCE_CALL
    case PLUS_PLUS: return CONCAT_CALL
    default: return 0
  }
}
// A member access needs a safe receiver: 5.map is a SyntaxError, (5).map is not.
const needsParens = node => node.type !== VARIABLE && node.type !== CALL && node.type !== LIST

// Helpers are declared at the top of the output, and only when used.
const linkPrefix = (node, kind, out) => {
  switch (kind) {
    case STAR_CALL: usedHelpers.add('$star'); return out + '$star('
    case FILTER_CALL: usedHelpers.add('$filter'); return out + '$filter('
    case PIPE_HELPER: usedHelpers.add('$pipe'); return out + '$pipe('
    case PIPE_CALL: return expr(node.right, out) + '('
    default: return needsParens(node.left) ? out + '(' : out
  }
}
const linkSuffix = (node, kind, out) => {
  if (kind <= PIPE_HELPER) return expr(node.right, out + ', ') + ')'
  if (kind === PIPE_CALL) return out + ')'
  if (needsParens(node.left)) out += ')'
  return expr(node.right, out + (kind === MAP_CALL ? '.map(' : kind === REDUCE_CALL ? '.reduce(' : '.concat(')) + ')'
}

// Pending links of the chains being emitted, as (node, kind) pairs. Shared: a nested chain (inside a right
// operand) pushes above its parent's links and pops back down to where it started.
const links = []

const chain = (node, kind, out) => {
  out = linkPrefix(node, kind, out)
  let left = node.left, leftKind = linkKind(left)
  // Most chains are a single link: no stack needed.
  if (leftKind === 0) return linkSuffix(node, kind, expr(left, out))
  const base = links.length
  do {
    links.push(node, kind)
    node = left
    kind = leftKind
    out = linkPrefix(node, kind, out)
    left = node.left
  } while ((leftKind = linkKind(left)) !== 0)
  out = linkSuffix(node, kind, expr(left, out))
  while (links.length > base) {
    kind = links.pop()
    out = linkSuffix(links.pop(), kind, out)
  }
  return out
}

const binary = (node, out) => {
  const { left, right } = node, type = node.value.type
  if (type === EQUAL) {
    const name = left.value.literal
    reference(name)
    assigned.add(name)
    return sub(right, out + jsName(name) + ' = ')
  }
  if (type === STAR) {
    return isNumeric(left) && isNumeric(right) ? sub(right, sub(left, out) + ' * ') : chain(node, STAR_CALL, out)
  }
  if (type === PIPE) return chain(node, right.type === VARIABLE && !hasAssignment(left) ? PIPE_CALL : PIPE_HELPER, out)
  if (type === MAP) return chain(node, MAP_CALL, out)
  if (type === REDUCE) return chain(node, REDUCE_CALL, out)
  if (type === FILTER) return chain(node, FILTER_CALL, out)
  if (type === PLUS_PLUS) return chain(node, CONCAT_CALL, out)
  if (type in JS_OPS) return sub(right, sub(left, out) + JS_OPS[type])
  throw `"Sayop nga operasyon" sa may linya: ${node.value.line}.`
}

// A switch on the (Symbol) node type: cheaper than a Symbol-keyed lookup table in this hot path.
const expr = (node, out) => {
  switch (node.type) {
    case LITERAL: {
      const value = node.value
      return out + (typeof value === 'string' ? JSON.stringify(value) : String(value)) // String(null) is 'null' too
    }
    case VARIABLE: {
      const name = node.value.literal
      reference(name)
      return out + jsName(name)
    }
    case GROUP: return expr(node.value, out)
    case LIST: return list(node.value, out + '[') + ']'
    case CALL: {
      const callee = node.value
      out = callee.type === VARIABLE || callee.type === CALL ? expr(callee, out) : expr(callee, out + '(') + ')'
      return list(node.args, out + '(') + ')'
    }
    case UNARY: return sub(node.right, out + (node.value.type === NOT ? '!' : '-'))
    case BINARY: return binary(node, out)
  }
}

// Statements are emitted already indented: pad is the indentation of the statement's own lines.
const lines = (statements, pad, out) => {
  for (let i = 0; i < statements.length; i++) out = statement(statements[i], pad, i ? out + '\n' : out)
  return out
}
const block = (statements, pad, out) =>
  statements.length ? lines(statements, pad + '  ', out + '{\n') + '\n' + pad + '}' : out + '{}'

const statement = (s, pad, out) => {
  switch (s.type) {
    case PRINT_STMT: return expr(s.value, out + pad + 'console.log(') + ');'
    // A bare string statement is parenthesised so it can never become a "use strict" directive.
    case EXPR_STMT: return s.value.type === LITERAL ? expr(s.value, out + pad + '(') + ');' : expr(s.value, out + pad) + ';'
    case RETURN_STMT: return expr(s.value, out + pad + 'return ') + ';'
    case IF_STMT:
      out = block(s.left, pad, expr(s.value, out + pad + 'if (') + ') ')
      return s.right ? block(s.right, pad, out + ' else ') : out
    // A himo binds its name when it runs (not hoisted), as in the interpreter.
    // Missing args and a missing `balik` are waray (null).
    case FN_STMT: {
      const params = s.params, name = jsName(s.value.literal)
      assigned.add(s.value.literal)
      const inner = pad + '  '
      out += pad + name + ' = function ' + name + '('
      for (let i = 0; i < params.length; i++) out += (i ? ', ' : '') + jsName(params[i].literal) + ' = null'
      out = body(s.body, params, inner, out + ') {\n')
      // Every statement emits some code, so the body is empty only when it has no statements.
      if (s.body.at(-1)?.type !== RETURN_STMT) out += (s.body.length ? '\n' : '') + inner + 'return null;'
      return out + '\n' + pad + '};'
    }
  }
}

const isParam = (params, name) => {
  for (let i = 0; i < params.length; i++) if (params[i].literal === name) return true
  return false
}

// A program or function body: one `let` for every name it assigns or defines with himo, minus params (tokens).
// The names are collected while the statements are emitted, so the `let` line is put in front afterwards.
// At the top level a name that is also a global starts out as that global, so it works until it is redefined.
// ponytail: reading an outer name *before* binding a same-named local (variable or himo) gives undefined here (hoisted let),
// while the interpreter reads the outer value. Needs flow analysis; add it if real programs hit it.
const body = (statements, params, pad, out, isTop = false) => {
  const outerAssigned = assigned
  const names = assigned = new Set()
  const code = lines(statements, pad, '')
  assigned = outerAssigned
  if (isTop) topNames = names
  let vars = ''
  for (const n of names) {
    if (isParam(params, n)) continue
    vars += (vars ? ', ' : '') + (isTop && isGlobal(n) ? `${jsName(n)} = ${globals[n].toString()}` : jsName(n))
  }
  return vars ? out + pad + 'let ' + vars + ';' + (code ? '\n' + code : '') : out + code
}

const transpile = statements => {
  usedHelpers = new Set()
  referenced = new Set()
  assigned = topNames = null
  links.length = 0 // left over if the previous call threw mid-chain
  const program = body(statements, [], '', '', true)

  // Globals from global.js, defined only when referenced and not declared by the program itself.
  let header = ''
  for (const name of usedHelpers) header += HELPERS[name] + '\n'
  for (const name of Object.keys(globals)) {
    if (referenced.has(name) && !topNames.has(name)) header += `const ${jsName(name)} = ${globals[name].toString()};\n`
  }
  // Every chunk above ends in a newline; the output as a whole doesn't.
  return program ? header + program : header.slice(0, -1)
}

module.exports = transpile

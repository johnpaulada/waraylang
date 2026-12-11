const tokenize   = require('./tokenize')
const parse      = require('./parse')
const interpret  = require('./interpret')
const toJs       = require('./transpile')

const run       = program => interpret(parse(tokenize(program)))
const transpile = program => toJs(parse(tokenize(program)))

module.exports = { run, transpile }

// node src/index.js program.waray [--transpile]
if (require.main === module) {
  const args = process.argv.slice(2)
  const path = args.find(arg => arg !== '--transpile')
  if (!path) {
    console.log('Usage: node src/index.js <program.waray> [--transpile]')
    process.exitCode = 1
  } else {
    try {
      const source = require('fs').readFileSync(path, 'utf8')
      if (args.includes('--transpile')) console.log(transpile(source))
      else if (run(source) !== 0) process.exitCode = 1
    } catch (e) {
      // Tokenize/parse errors are thrown strings; runtime errors are printed by interpret itself.
      console.log(e instanceof Error ? e.message : e)
      process.exitCode = 1
    }
  }
}

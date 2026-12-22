// Report JavaScript newer than the fork's engine floor (Pale Moon 28).
//
// A single `?.` below that floor is a SyntaxError that takes the whole script
// down, and Node accepts all of it, so `node --check` cannot tell. Upstream
// writes current JavaScript: port-upstream.mjs runs this over every module it
// generates, and the command line covers every script that ships:
//
//   node tools/syntax-floor.mjs             # src/** and chrome/**
//   node tools/syntax-floor.mjs file.js…    # only these files
//
// It reads tokens, not text, so comments, strings and regular expressions can
// mention the newer syntax freely.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Longest first: `??=` must not read as `??` followed by `=`.
const PUNCTUATORS = [
  '>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=',
  '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=',
  '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '**',
];
const IDENTIFIER_START = /[A-Za-z_$\u0080-\uffff]/;
const IDENTIFIER_PART = /[\w$\u0080-\uffff]/;
// After these words a slash starts a regular expression, not a division.
const REGEXP_AFTER_WORD = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do',
  'else', 'await', 'yield',
]);

/**
 * Split a script into tokens: { type, value, line }, where type is 'word',
 * 'number', 'string', 'template', 'regexp' or 'punctuator'. Comments are
 * dropped; the expressions inside a template literal are tokenized in place.
 */
export function tokenize(text) {
  const tokens = [];
  // One entry per open `{`: true where the matching `}` resumes a template.
  const braces = [];
  let at = 0;
  let line = 1;

  const push = (type, value) => {
    tokens.push({ type, value, line });
    line += value.split('\n').length - 1;
  };
  const fail = (what) => {
    throw new SyntaxError(`line ${line}: unterminated ${what}`);
  };
  const regexpMayStart = () => {
    const previous = tokens[tokens.length - 1];
    if (!previous) return true;
    if (previous.type === 'word') return REGEXP_AFTER_WORD.has(previous.value);
    if (previous.type !== 'punctuator') return false;
    return previous.value !== ')' && previous.value !== ']' && previous.value !== '}';
  };
  // From a backtick, or from the `}` that closes an expression, up to the next
  // `${` or the closing backtick.
  const readTemplate = () => {
    let end = at + 1;
    while (end < text.length) {
      if (text[end] === '\\') {
        end += 2;
      } else if (text[end] === '`') {
        push('template', text.slice(at, end + 1));
        at = end + 1;
        return;
      } else if (text[end] === '$' && text[end + 1] === '{') {
        push('template', text.slice(at, end + 2));
        at = end + 2;
        braces.push(true);
        return;
      } else {
        end += 1;
      }
    }
    fail('template literal');
  };

  while (at < text.length) {
    const char = text[at];
    if (char === '\n') {
      line += 1;
      at += 1;
    } else if (/\s/.test(char)) {
      at += 1;
    } else if (text.startsWith('//', at)) {
      const end = text.indexOf('\n', at);
      at = end === -1 ? text.length : end;
    } else if (text.startsWith('/*', at)) {
      const end = text.indexOf('*/', at + 2);
      if (end === -1) fail('comment');
      line += text.slice(at, end).split('\n').length - 1;
      at = end + 2;
    } else if (char === '"' || char === "'") {
      let end = at + 1;
      while (end < text.length && text[end] !== char) {
        end += text[end] === '\\' ? 2 : 1;
      }
      if (end >= text.length) fail('string');
      push('string', text.slice(at, end + 1));
      at = end + 1;
    } else if (char === '`') {
      readTemplate();
    } else if (char === '/' && regexpMayStart()) {
      let end = at + 1;
      let inClass = false;
      while (end < text.length && (inClass || text[end] !== '/')) {
        if (text[end] === '\n') fail('regular expression');
        if (text[end] === '[') inClass = true;
        if (text[end] === ']') inClass = false;
        end += text[end] === '\\' ? 2 : 1;
      }
      if (end >= text.length) fail('regular expression');
      end += 1;
      while (end < text.length && IDENTIFIER_PART.test(text[end])) end += 1;
      push('regexp', text.slice(at, end));
      at = end;
    } else if (/[0-9]/.test(char) || (char === '.' && /[0-9]/.test(text[at + 1] || ''))) {
      const [number] = /^(?:0[xXbBoO][\w]+|[\d_]*\.?[\d_]*(?:[eE][+-]?[\d_]+)?n?)/.exec(
        text.slice(at, at + 64)
      );
      push('number', number);
      at += number.length;
    } else if (IDENTIFIER_START.test(char) || char === '#') {
      let end = at + 1;
      while (end < text.length && IDENTIFIER_PART.test(text[end])) end += 1;
      push('word', text.slice(at, end));
      at = end;
    } else if (char === '}' && braces.length && braces[braces.length - 1]) {
      braces.pop();
      readTemplate();
    } else {
      let value = PUNCTUATORS.find((candidate) => text.startsWith(candidate, at)) || char;
      // `a ?.5 : b` is a conditional, not an optional chain.
      if (value === '?.' && /[0-9]/.test(text[at + 2] || '')) value = '?';
      if (value === '{') braces.push(false);
      if (value === '}') braces.pop();
      push('punctuator', value);
      at += value.length;
    }
  }
  return tokens;
}

const NEWER_PUNCTUATORS = {
  '?.': 'optional chaining (?.)',
  '??': 'nullish coalescing (??)',
  '??=': 'logical assignment (??=)',
  '||=': 'logical assignment (||=)',
  '&&=': 'logical assignment (&&=)',
};
const NEWER_GLOBALS = new Set(['globalThis', 'structuredClone']);
const NEWER_STATICS = new Set(['Object.fromEntries', 'Object.hasOwn']);
const NEWER_METHODS = new Set(['finally', 'replaceAll', 'matchAll', 'at']);

/**
 * Everything in a script that the engine floor does not have.
 * @returns {Array<{line: number, what: string}>}
 */
export function floorViolations(text) {
  const tokens = tokenize(text);
  const found = [];
  const report = (token, what) => found.push({ line: token.line, what });
  // Open brackets; 'class' marks a class body, where `=` and a bare name
  // ending in `;` can only be a field.
  const open = [];
  let classAhead = false;

  tokens.forEach((token, index) => {
    const previous = tokens[index - 1] || {};
    const next = tokens[index + 1] || {};
    const afterDot = previous.value === '.' || previous.value === '?.';

    if (token.type === 'number') {
      if (token.value.includes('_')) report(token, 'numeric separator');
      if (/^\d+n$/.test(token.value)) report(token, 'BigInt literal');
      return;
    }
    if (token.type === 'regexp') {
      const close = token.value.lastIndexOf('/');
      if (/[sdv]/.test(token.value.slice(close))) report(token, 'regular expression flag');
      if (/\(\?</.test(token.value)) report(token, 'regular expression lookbehind or named group');
      return;
    }
    if (token.type === 'word') {
      const { value } = token;
      if (value[0] === '#') report(token, 'private class member');
      if (!afterDot) {
        if (value === 'class' && next.value !== ':') classAhead = true;
        if (value === 'catch' && next.value === '{') report(token, 'catch without a binding');
        if (value === 'for' && next.value === 'await') report(token, 'for await');
        if (NEWER_GLOBALS.has(value)) report(token, value);
        // `import`/`export` as statements, and `import()`; a property of that
        // name (`{ import: … }`) is an ordinary word.
        if ((value === 'import' || value === 'export') && next.value !== ':') {
          report(token, `${value} (ES module)`);
        }
      } else {
        const member = `${(tokens[index - 2] || {}).value}.${value}`;
        if (NEWER_STATICS.has(member)) report(token, member);
        if (NEWER_METHODS.has(value) && next.value === '(') report(token, `.${value}()`);
      }
      return;
    }
    if (token.type === 'template') {
      // Opens an expression unless it closes the literal.
      if (token.value.startsWith('}')) open.pop();
      if (token.value.endsWith('${')) open.push('${');
      return;
    }
    if (token.type !== 'punctuator') return;

    if (NEWER_PUNCTUATORS[token.value]) report(token, NEWER_PUNCTUATORS[token.value]);
    const inClassBody = open[open.length - 1] === 'class';
    if (inClassBody && token.value === '=') report(token, 'class field');
    // A field without a value: `name;` or `static name;`.
    const beforeName = (tokens[index - 2] || {}).value;
    if (
      inClassBody &&
      token.value === ';' &&
      previous.type === 'word' &&
      ['{', '}', ';', 'static'].includes(beforeName)
    ) {
      report(token, 'class field');
    }
    if (inClassBody && token.value === '{' && previous.value === 'static') {
      report(token, 'class static block');
    }
    if (token.value === '(' || token.value === '[') {
      open.push(token.value);
    } else if (token.value === '{') {
      open.push(classAhead ? 'class' : '{');
      classAhead = false;
    } else if (token.value === ')' || token.value === ']' || token.value === '}') {
      open.pop();
    }
  });

  if (open.length) {
    throw new SyntaxError(`${open.length} bracket(s) left open: ${open.join(' ')}`);
  }
  return found;
}

function shippedScripts() {
  const scripts = [];
  for (const dir of ['src', 'chrome']) {
    for (const rel of fs.readdirSync(path.join(repoRoot, dir), { recursive: true })) {
      if (/\.jsm?$/.test(rel)) scripts.push(path.join(repoRoot, dir, rel));
    }
  }
  return scripts.sort();
}

function main(argv) {
  const files = argv.length ? argv.map((file) => path.resolve(file)) : shippedScripts();
  let failures = 0;
  for (const file of files) {
    const name = path.relative(repoRoot, file).replace(/\\/g, '/');
    let violations;
    try {
      violations = floorViolations(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'));
    } catch (error) {
      violations = [{ line: 0, what: `cannot read: ${error.message}` }];
    }
    failures += violations.length;
    for (const { line, what } of violations) console.error(`${name}:${line}: ${what}`);
  }
  console.log(`${files.length} scripts, ${failures} finding(s) newer than Pale Moon 28`);
  return failures ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}

// Finds the wording that is sent to Claude. Used by tests/claude-prompt-preservation.cjs to compare
// the code against tests/fixtures/protected-claude-prompts.json, so one rule decides what is protected.
//
// PROMPT_FILES lists every file that holds instruction wording for the Claude pipeline. CLAUDE_CALLERS
// is the set of functions that send wording to the model; the test fails if any other file calls one of
// them, so a new prompt file cannot appear without being protected.
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const ROOT = path.join(__dirname, '..', '..');

const PROMPT_FILES = [
  'app/lib/equivalence-research-prompt.ts',
  'app/lib/claude-preview.ts',
  'app/lib/medicine-research.ts',
  'app/lib/human-leaflet-format.ts',
  'app/lib/sonnet-research-matches.ts',
  'app/lib/equivalent-verification.ts',
  'app/lib/leaflet-identity.ts',
  'app/lib/bare-equivalent-search.ts',
  'app/lib/sonnet-client.ts',
  'app/lib/veterinary-sections.ts',
  'app/lib/readable-leaflet.ts',
];

// Lists that are part of the instruction contract: the prompts require these exact section names and
// the page parser splits the reply on them. Changing one changes what the model is asked to produce.
const PROTECTED_LISTS = {
  'app/lib/veterinary-sections.ts': ['VETERINARY_TOPICS'],
  'app/lib/readable-leaflet.ts': ['LEAFLET_HEADINGS'],
};

const CLAUDE_CALLERS = ['claudeMessage', 'claudeResearch', 'claudeResearchText', 'claudeCompletion'];

// Prose, not code: a literal of at least 40 characters with at least five spaces in it. This keeps
// identifiers, keys, URLs, regular expressions and short labels out, and every instruction in.
function isProse(text) {
  const inner = text.slice(1, -1);
  return inner.length >= 40 && (inner.match(/ /g) || []).length >= 5;
}

function declarationName(node, ast) {
  for (let n = node; n; n = n.parent) {
    if (ts.isVariableDeclaration(n) && n.name) return n.name.getText(ast);
    if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.name) return n.name.getText(ast);
  }
  return '(top level)';
}

function readSource(file) {
  return fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
}

// Every piece of instruction wording in one file, in source order, with the declaration it sits in.
function promptsIn(file) {
  const source = readSource(file);
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const strings = [];
  (function visit(node) {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
      const text = node.getText(ast);
      if (isProse(text)) strings.push({ in: declarationName(node, ast), text });
    }
    ts.forEachChild(node, visit);
  })(ast);
  const lists = {};
  for (const name of PROTECTED_LISTS[file] || []) {
    const found = ast.statements
      .filter(ts.isVariableStatement)
      .flatMap(st => st.declarationList.declarations)
      .find(d => d.name.getText(ast) === name);
    if (found && found.initializer) lists[name] = found.initializer.getText(ast);
  }
  return { strings, ...(Object.keys(lists).length ? { lists } : {}) };
}

// Which model answers, and how hard it thinks. Both change the answer a person gets, so they are
// protected alongside the wording. Model names are matched as written in the code, including the
// fallbacks behind the MEDICEA_AI_MODEL_* variables.
const SETTING_FILES = PROMPT_FILES.concat(['app/lib/ai-config.ts']);

function settingsIn(file) {
  const source = readSource(file);
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const settings = [];
  (function visit(node) {
    if (ts.isPropertyAssignment(node) && node.name.getText(ast) === 'effort') {
      settings.push({ in: declarationName(node, ast), setting: 'effort', value: node.initializer.getText(ast) });
    }
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && /^['"`]claude-[a-z0-9.-]+['"`]$/.test(node.getText(ast))) {
      settings.push({ in: declarationName(node, ast), setting: 'model', value: node.getText(ast) });
    }
    ts.forEachChild(node, visit);
  })(ast);
  return settings;
}

function protectedSettings() {
  const out = {};
  for (const file of SETTING_FILES) {
    const settings = settingsIn(file);
    if (settings.length) out[file] = settings;
  }
  return out;
}

function protectedPrompts() {
  const out = {};
  for (const file of PROMPT_FILES) out[file] = promptsIn(file);
  return out;
}

// Any file under app/ or lib/ that sends wording to Claude. Used to prove the list above is complete.
function filesCallingClaude() {
  const found = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = dir + '/' + entry.name;
      if (entry.isDirectory()) { if (entry.name !== 'node_modules') walk(rel); continue; }
      if (!/\.tsx?$/.test(entry.name)) continue;
      const source = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      if (CLAUDE_CALLERS.some(name => new RegExp('\\b' + name + '\\s*\\(').test(source))) found.push(rel);
    }
  })('app');
  (function walk(dir) {
    for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = dir + '/' + entry.name;
      if (entry.isDirectory()) { if (entry.name !== 'node_modules') walk(rel); continue; }
      if (!/\.tsx?$/.test(entry.name)) continue;
      const source = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      if (CLAUDE_CALLERS.some(name => new RegExp('\\b' + name + '\\s*\\(').test(source))) found.push(rel);
    }
  })('lib');
  return found.sort();
}

module.exports = { PROMPT_FILES, PROTECTED_LISTS, CLAUDE_CALLERS, SETTING_FILES, promptsIn, protectedPrompts, settingsIn, protectedSettings, filesCallingClaude };

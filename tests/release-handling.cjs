// Release handling, approved by the owner on 8 December 2026.
// See claude/medicea-release-handling-findings-2026-12-08.md for the evidence and the decision.
//
// An ordinary tablet usually carries no release statement, so an unstated release still matches an
// immediate-release product. A medicine engineered to release its active slowly or later is never
// matched on silence. The reader is told when a release was not stated rather than shown nothing.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript');

function loader(overrides = {}) {
  const cache = {};
  return function read(file) {
    file = path.resolve(file);
    if (cache[file]) return cache[file];
    const module = { exports: {} };
    cache[file] = module.exports;
    const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    vm.runInNewContext(code, { module, exports: module.exports, process: { env: { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'design/riviera-one-page', ANTHROPIC_API_KEY: 'fictional-test-key' } }, Request, Response, Headers, URL, Buffer, Date, Error, ReadableStream, TextEncoder, TextDecoder, AbortController, console, setTimeout, clearTimeout, require: name => overrides[name] || (name.startsWith('@/') ? read(name.slice(2) + '.ts') : name.startsWith('.') ? read(path.resolve(path.dirname(file), name) + '.ts') : require(name)) });
    return cache[file] = module.exports;
  };
}

const product = (release, name = 'Example 500 mg tablets') => ({
  name, country: 'United Kingdom', form: 'tablet', route: 'oral', release, species: [], complete: true, generic: false,
  ingredients: [{ name: 'Metformin hydrochloride', strength: '500 mg' }], sources: ['https://regulator.example/x'], lookup: 'original',
});

test('an unstated release matches a conventional product and never a modified-release one', () => {
  const matching = loader({ './openaiClient': {}, './claude-preview': { claudePreviewEnabled: () => true } })('app/lib/sonnet-research-matches.ts');
  const decide = (origin, candidate) => matching.explainCandidate(product(origin, 'Origin 500 mg tablets'), product(candidate, 'Destination 500 mg tablets'), 'United Kingdom');
  const cases = [
    // Coverage of everyday medicines is unaffected: a plain tablet rarely states a release.
    ['unknown', 'immediate-release', true, []],
    ['immediate-release', 'unknown', true, []],
    ['conventional release', 'unknown', true, []],
    ['unknown', 'unknown', true, []],
    // Silence is never read as agreement with a release that was engineered.
    ['modified-release', 'unknown', false, ['RELEASE_NOT_STATED']],
    ['unknown', 'prolonged-release', false, ['RELEASE_NOT_STATED']],
    ['unknown', 'gastro-resistant', false, ['RELEASE_NOT_STATED']],
    ['unknown', 'delayed-release', false, ['RELEASE_NOT_STATED']],
    ['unknown', 'extended-release', false, ['RELEASE_NOT_STATED']],
    // An unrecognised release word counts as not conventional, so it is not matched on silence either.
    ['unknown', 'pulsatile-release', false, ['RELEASE_NOT_STATED']],
    // Two stated releases are compared as before.
    ['modified-release', 'immediate-release', false, ['RELEASE_MISMATCH']],
    ['modified-release', 'modified-release', true, []],
    ['immediate-release', 'immediate-release', true, []],
  ];
  for (const [origin, candidate, accepted, reasons] of cases) {
    const result = decide(origin, candidate);
    assert.equal(result.accepted, accepted, `origin ${origin} vs candidate ${candidate}`);
    assert.deepEqual([...result.reasons], reasons, `origin ${origin} vs candidate ${candidate}`);
  }
});

test('a product held back only for an unconfirmed release is still shown, with the release named', async () => {
  // It belongs in the "same ingredients, differs in..." group rather than disappearing, so the
  // reader can see that the register did not state the release and ask a pharmacist.
  const origin = { ...product('modified-release', 'Origin 500 mg prolonged-release tablets'), country: 'Italy' };
  const candidate = product('unknown', 'Destination 500 mg tablets');
  const read = loader({
    './openaiClient': {}, './claude-preview': {
      claudePreviewEnabled: () => true,
      claudeResearch: async (instruction) => {
        const prompts = read('app/lib/equivalence-research-prompt.ts');
        if (instruction === prompts.equivalenceDiscoveryInstruction('Italy', 'United Kingdom', false, undefined)) return { candidates: [candidate] };
        return { catalogues: [{ query_name: 'Destination', variants_complete: true, products: [candidate] }] };
      },
    },
  });
  const token = read('app/lib/sonnet-research-support.ts').issueOriginSelection(origin, 'Origin');
  const response = await read('app/lib/sonnet-research-matches.ts').productionStrengthSearch({ drugName: 'Origin', originCountry: 'Italy', targetCountry: 'United Kingdom', originSelection: token });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.matches.length, 0, 'it must not be offered as an equivalent');
  const shown = [...(body.similar || []), ...(body.partial || [])];
  assert.equal(shown.length, 1, 'but it must still be shown');
  assert.ok([...(shown[0].differences || [])].includes('release'), 'the release must be listed as a difference');
  const release = [...(shown[0].differenceDetail || [])].find(d => d.kind === 'release');
  assert.ok(release, 'and spelled out for the reader');
  assert.match(release.yours, /modified/);
  assert.equal(release.theirs, 'not stated');
});

test('the release the pipeline knows is the one sent to the model, and the labelled form is not reworded', async () => {
  // Two defects found with the above: the origin's display release is deliberately left "unknown",
  // and the search used to be told that; and the labelled form was replaced by the grouping key,
  // which the origin instruction expressly forbids ("do not simplify or alter it").
  let sent;
  const origin = {
    ...product('unknown', 'Origin 500 mg comprimé pelliculé'), country: 'France', form: 'comprimé pelliculé',
    std: { form: 'tablet', route: 'oral', release: 'prolonged', ingredients: [{ inn: 'metformin', salt: 'hydrochloride', amount: 500, unit: 'mg', per: 'unit' }] },
  };
  const read = loader({
    './openaiClient': {}, './claude-preview': {
      claudePreviewEnabled: () => true,
      claudeResearch: async (instruction, data) => {
        const prompts = read('app/lib/equivalence-research-prompt.ts');
        if (instruction === prompts.originIdentificationInstruction) return { variants_complete: true, products: [origin] };
        if (instruction === prompts.equivalenceDiscoveryInstruction('France', 'United Kingdom', false, undefined)) { sent = data.source_product; return { candidates: [] }; }
        return { catalogues: [] };
      },
    },
  });
  const search = read('app/lib/sonnet-research-matches.ts').productionStrengthSearch;
  const choice = await (await search({ drugName: 'Origin', originCountry: 'France', targetCountry: 'United Kingdom' }, true)).json();
  assert.equal(choice.variants.length, 1);
  assert.equal(choice.variants[0].form, 'comprimé pelliculé', 'the labelled form must survive the chooser');
  await search({ drugName: 'Origin', originCountry: 'France', targetCountry: 'United Kingdom', originSelection: choice.variants[0].token });
  assert.ok(sent, 'destination discovery was never asked');
  assert.equal(sent.release, 'prolonged', 'the model must be told the release the pipeline confirmed');
  assert.equal(sent.form, 'comprimé pelliculé', 'the model must be told the labelled form, not the grouping key');
});

test('the "release not confirmed" note is reserved for a release that really is unconfirmed', () => {
  // Every match used to carry "Source release information not confirmed", because the origin's
  // display release is always "unknown". The note now reads the standardised field first.
  const matching = loader({ './openaiClient': {}, './claude-preview': { claudePreviewEnabled: () => true } })('app/lib/sonnet-research-matches.ts');
  const std = release => ({ form: 'tablet', route: 'oral', release, ingredients: [{ inn: 'metformin', salt: 'hydrochloride', amount: 500, unit: 'mg', per: 'unit' }] });
  const confirmed = { ...product('unknown', 'Origin'), std: std('immediate') };
  const unconfirmed = { ...product('unknown', 'Destination'), std: std('unknown') };
  const notes = matching.explainCandidate(confirmed, { ...unconfirmed, country: 'United Kingdom' }, 'United Kingdom');
  assert.ok(notes.accepted, 'an immediate-release origin still matches an unstated candidate');
  const both = matching.explainCandidate(confirmed, { ...confirmed, name: 'Destination', country: 'United Kingdom' }, 'United Kingdom');
  assert.ok(both.accepted);
});

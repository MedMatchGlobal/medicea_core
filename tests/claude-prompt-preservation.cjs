// Protects every instruction sent to Claude, at the owner's instruction of 8 December 2026.
//
// tests/prompt-preservation.cjs guards the nine OpenAI-era files. It does not look at the Claude
// pipeline, which is what the site runs on this branch, so until now that wording was guarded by
// nothing. This test closes that gap: the exact words, the section lists the prompts require, and the
// list of files allowed to hold prompts are all compared against a baseline the owner approves.
//
// If this test fails, the wording that goes to the model has changed. Obtain the owner's explicit
// approval for that specific change, then update tests/fixtures/protected-claude-prompts.json by hand
// for that entry alone. Never regenerate the baseline to make a failure go away.
const test = require('node:test');
const assert = require('node:assert/strict');
const baseline = require('./fixtures/protected-claude-prompts.json');
const { PROMPT_FILES, PROTECTED_LISTS, SETTING_FILES, promptsIn, settingsIn, filesCallingClaude } = require('./fixtures/claude-prompt-extract.cjs');

const APPROVAL = 'Obtain the owner\'s explicit approval for this specific change; do not regenerate the baseline.';

test('every instruction sent to Claude is word for word the approved one', () => {
  for (const file of PROMPT_FILES) {
    const current = promptsIn(file), expected = baseline[file];
    assert.ok(expected, `${file} holds prompt wording but is not in the baseline. ${APPROVAL}`);
    // Compared one string at a time, so a failure names the declaration and shows only the words
    // that moved, rather than a whole file of differences.
    assert.equal(current.strings.length, expected.strings.length,
      `${file} now holds ${current.strings.length} instruction strings, not ${expected.strings.length}. ${APPROVAL}`);
    for (let i = 0; i < expected.strings.length; i++) {
      assert.equal(current.strings[i].in, expected.strings[i].in,
        `${file}: instruction ${i + 1} moved from ${expected.strings[i].in} to ${current.strings[i].in}. ${APPROVAL}`);
      assert.equal(current.strings[i].text, expected.strings[i].text,
        `${file}: the wording in ${expected.strings[i].in} changed. ${APPROVAL}`);
    }
    for (const name of PROTECTED_LISTS[file] || []) {
      assert.equal(current.lists?.[name], expected.lists?.[name],
        `${file}: ${name} changed. The prompts require these exact names and the page parser splits the reply on them. ${APPROVAL}`);
    }
  }
});

test('no file outside the protected list may send wording to Claude', () => {
  // This is what makes the protection complete: a new prompt file cannot appear unguarded, because
  // anything that calls the Claude helpers has to be on the list the test above checks.
  const senders = filesCallingClaude();
  const unprotected = senders.filter(file => !PROMPT_FILES.includes(file));
  assert.deepEqual(unprotected, [],
    `These files send wording to Claude but are not protected: ${unprotected.join(', ')}. Add them to PROMPT_FILES and to the baseline. ${APPROVAL}`);
  assert.ok(senders.length >= 5, 'The search for Claude callers found almost nothing, so it is no longer looking in the right place.');
});

test('the baseline holds no file that has stopped holding prompts', () => {
  // A stale entry would quietly protect nothing, and would hide the loss of a prompt.
  const extra = Object.keys(baseline).filter(file => file !== 'settings' && !PROMPT_FILES.includes(file));
  assert.deepEqual(extra, [], `The baseline still lists ${extra.join(', ')}, which is no longer a prompt file.`);
  // A file may be on the list because it sends wording without holding any of its own
  // (app/lib/sonnet-client.ts is one), so an empty entry is allowed. What is not allowed is the set
  // as a whole shrinking: that would mean instructions had been deleted rather than reworded.
  const total = PROMPT_FILES.reduce((sum, file) => sum + baseline[file].strings.length, 0);
  assert.ok(total >= 40, `The baseline now protects only ${total} instruction strings. ${APPROVAL}`);
});

test('the model that answers, and how hard it thinks, are the approved ones', () => {
  // A quieter change than a reworded instruction, and it alters every answer: swapping Haiku for
  // Sonnet, or low effort for high, costs more and reads differently.
  for (const file of SETTING_FILES) {
    const current = settingsIn(file), expected = baseline.settings[file] || [];
    assert.deepEqual(current, expected, `${file}: a Claude model or effort setting changed. ${APPROVAL}`);
  }
  const files = Object.keys(baseline.settings);
  assert.deepEqual(files.filter(file => !SETTING_FILES.includes(file)), [], 'The baseline holds settings for a file that is no longer checked.');
});

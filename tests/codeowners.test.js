import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { toRegExp, parseCodeowners } from '../scripts/lib/codeowners.js';
import { classifyRisk } from '../scripts/lib/risk.js';
import { parsePolicy } from '../scripts/lib/policy.js';

test('pattern cases from hmarr/codeowners testdata/patterns.json', () => {
  // Fixture copied from https://github.com/hmarr/codeowners at 11d3ff2; its MIT license
  // sits beside it.
  const cases = JSON.parse(readFileSync(new URL('./fixtures/codeowners-patterns.json', import.meta.url), 'utf8'));
  const checks = cases.flatMap((c) => Object.entries(c.paths).map(([path, want]) => [c.pattern, path, want]));
  assert.equal(checks.length, 153);
  for (const [pattern, path, want] of checks) {
    assert.equal(toRegExp(pattern).test(path), want, `${JSON.stringify(pattern)} against ${path}`);
  }
});

test("examples from GitHub's CODEOWNERS docs", () => {
  const owns = (pattern, path) => parseCodeowners(`${pattern} @o`)(path);
  for (const [pattern, path, want] of [
    ['*', 'a/b/c', true],
    ['*.js', 'src/deep/app.js', true],
    ['*.go', 'main.go', true],
    ['*.txt', 'notes/a.txt', true],
    ['/build/logs/', 'build/logs/2026/a.log', true],
    ['/build/logs/', 'src/build/logs/a.log', false],
    ['docs/*', 'docs/getting-started.md', true],
    ['docs/*', 'docs/build-app/troubleshooting.md', false],
    ['apps/', 'apps/a', true],
    ['apps/', 'x/y/apps/a', true],
    ['/docs/', 'docs/build-app/troubleshooting.md', true],
    ['/docs/', 'x/docs/a', false],
    ['/scripts/', 'scripts/a.sh', true],
    ['**/logs', 'build/logs/a', true],
    ['**/logs', 'deeply/nested/logs/a', true],
    ['/.github/', '.github/workflows/ci.yml', true],
    ['*.js', 'APP.JS', false],
  ]) assert.equal(owns(pattern, path), want, `${pattern} against ${path}`);

  const emptied = parseCodeowners('/apps/ @octocat\n/apps/github');
  assert.deepEqual([emptied('apps/a'), emptied('apps/github/a')], [true, false]);
  const reassigned = parseCodeowners('/apps/ @octocat\n/apps/github @doctocat');
  assert.equal(reassigned('apps/github/a'), true);
});

test('parsing: comments, escapes, BOM, CRLF, negation, owner tokens', () => {
  const owned = parseCodeowners([
    '\uFEFF/bom @o',
    '# /commented-line @o',
    '  /indented\t@o # trailing comment',
    '/comment-is-not-an-owner # @o',
    'with\\ space\\ #x @o',
    '/bad-owner not-a-valid-owner',
    '/kept @o',
    '!/kept',
    '/crlf @o',
    '',
  ].join('\r\n'));
  for (const path of ['bom', 'indented', 'with space #x', 'bad-owner', 'kept', 'crlf']) assert.ok(owned(path), path);
  for (const path of ['commented-line', 'comment-is-not-an-owner', 'trailing', 'other']) assert.ok(!owned(path), path);
});

const policy = parsePolicy(`
version: 1
authors: [a]
humans: [h]
risk:
  human_required_paths: ["migrations/**"]
`);
const lowDeps = parsePolicy('version: 1\nauthors: [a]\nhumans: [h]\nrisk: { dependency_changes: low }\n');
const f = (filename, more) => ({ filename, additions: 1, deletions: 0, ...more });
const reason = (r) => r.reasons.find((x) => x.startsWith('CODEOWNERS paths changed'));

test('a code-owned path is high and human-required, under its own reason', () => {
  const r = classifyRisk([f('src/a.js'), f('README.md')], policy, parseCodeowners('/src/ @o'));
  assert.deepEqual([r.level, r.humanRequired, r.causes], ['high', true, ['configured-path']]);
  assert.equal(reason(r), 'CODEOWNERS paths changed: src/a.js');
});

test('renaming out of an owned path still counts', () => {
  const owned = parseCodeowners('/src/ @o\n/lib/');
  const r = classifyRisk([f('lib/a.js', { previous_filename: 'src/a.js' })], policy, owned);
  assert.equal(reason(r), 'CODEOWNERS paths changed: lib/a.js');
});

test('a file in both the policy list and CODEOWNERS gets both reasons', () => {
  const r = classifyRisk([f('migrations/1.sql')], policy, parseCodeowners('/migrations/ @o'));
  assert.ok(reason(r));
  assert.ok(r.reasons.some((x) => x.startsWith('human-required paths changed')));
});

test('built-in and dependency_changes: human hits are not reported again', () => {
  const all = parseCodeowners('* @o');
  const r = classifyRisk([f('.github/x.yml'), f('CODEOWNERS'), f('docs/CODEOWNERS'), f('package.json')], policy, all);
  assert.equal(reason(r), undefined);
  assert.deepEqual(r.causes, ['protected-path', 'deps']);
});

test('a code-owned manifest stays human-required when dependency_changes is lowered', () => {
  const r = classifyRisk([f('package.json')], lowDeps, parseCodeowners('/package.json @o'));
  assert.deepEqual([r.level, r.humanRequired], ['high', true]);
});

test('an ownerless line never cancels a built-in or policy path', () => {
  const none = parseCodeowners('* @o\n/.github/\n/migrations/');
  for (const path of ['.github/x.yml', 'migrations/1.sql']) {
    const r = classifyRisk([f(path)], policy, none);
    assert.deepEqual([r.humanRequired, reason(r)], [true, undefined], path);
  }
});

test('CODEOWNERS outside .github/ is a built-in human path, root and docs/ only', () => {
  for (const path of ['CODEOWNERS', 'docs/CODEOWNERS']) assert.ok(classifyRisk([f(path)], policy).humanRequired, path);
  assert.ok(!classifyRisk([f('src/CODEOWNERS')], policy).humanRequired);
});

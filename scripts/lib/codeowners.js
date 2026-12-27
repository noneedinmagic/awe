/**
 * CODEOWNERS parsing and path matching. Deliberately not `globToRegExp` (risk.js): there
 * `/dir/` and `/dir` do not cover the directory's contents, and several matches do not
 * resolve last-one-wins.
 *
 * `toRegExp` is a port of buildPatternRegex from https://github.com/hmarr/codeowners
 * (match.go at 11d3ff2), used under its license:
 *
 * MIT License
 *
 * Copyright (c) 2020 Harry Marr
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

// GitHub uses the first of these that exists.
export const CODEOWNERS_PATHS = ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS'];

export function toRegExp(pattern) {
  if (pattern === '/') return /(?!)/;
  let segs = pattern.split('/');
  if (segs[0] === '') segs = segs.slice(1);
  else if ((segs.length === 1 || (segs.length === 2 && segs[1] === '')) && segs[0] !== '**') segs = ['**', ...segs];
  if (segs.length > 1 && segs.at(-1) === '') segs[segs.length - 1] = '**';
  const last = segs.length - 1;
  let re = '';
  let needSlash = false;
  segs.forEach((seg, i) => {
    if (seg === '**') {
      if (i === 0 && i === last) re += '.+';
      else if (i === 0) { re += '(?:.+/)?'; needSlash = false; }
      else if (i === last) re += '/.*';
      else { re += '(?:/.+)?'; needSlash = true; }
      return;
    }
    if (needSlash) re += '/';
    needSlash = true;
    if (seg === '*') { re += '[^/]+'; return; } // `dir/*` owns direct children only
    for (let j = 0; j < seg.length; j++) {
      let c = seg[j];
      if (c === '\\' && j + 1 < seg.length) { j += 1; c = seg[j]; }
      else if (c === '*') { re += '[^/]*'; continue; }
      else if (c === '?') { re += '[^/]'; continue; }
      re += c.replace(/[.*+?^${}()|[\]\\]/, '\\$&');
    }
    if (i === last) re += '(?:/.*)?';
  });
  return new RegExp(`^${re}$`, 'su');
}

/**
 * The file's pattern lines, in file order. Owners are not validated: any token after the
 * pattern counts, so a line GitHub would reject errs towards flagging.
 */
export function codeownersRules(text) {
  const rules = [];
  for (const line of text.replace(/^\uFEFF/, '').split('\n')) {
    // Fields are space- or tab-separated, except where `\` escapes the space.
    const tokens = line.match(/(?:\\.|[^ \t\r\\])+/g) ?? [];
    const comment = tokens.findIndex((t) => t.startsWith('#'));
    const [pattern, ...owners] = comment === -1 ? tokens : tokens.slice(0, comment);
    // GitHub does not support `!` negation and skips such lines.
    if (!pattern || pattern.startsWith('!')) continue;
    rules.push({ pattern, re: toRegExp(pattern), owned: owners.length > 0 });
  }
  return rules;
}

/**
 * Parse a CODEOWNERS file into a `path → is it owned` test. The last matching line wins,
 * and a matching line with no owner un-owns.
 */
export function parseCodeowners(text) {
  const rules = codeownersRules(text).reverse();
  return (path) => rules.find((r) => r.re.test(path))?.owned ?? false;
}

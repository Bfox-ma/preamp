// Saved secrets (src/core/secrets.ts, ADR 0036): what can be saved or asked for, and values kept out of output.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { askedNames, badName, badValue, hider, streamHider } from '../src/core/secrets';

describe('names, values, requests', () => {
  test('names', () => {
    for (const ok of ['DATABASE_URL', 'stripe_key', '_X1']) assert.equal(badName(ok), undefined, ok);
    for (const no of ['', '1X', 'A B', 'A=B', 'A-B', 'x'.repeat(65), 'Path', 'NODE_OPTIONS', 'ANTHROPIC_API_KEY', 'git_ssh', 'QUILL_LANE', 'PORT']) assert.ok(badName(no), no);
  });
  test('values', () => {
    assert.equal(badValue('abcdef'), undefined);
    for (const no of ['', '12345', '   ab   ', 'abc\0defg', 'x'.repeat(16_001)]) assert.ok(badValue(no));
  });
  test('a request: saved names, each once, any case; missing ones named; never a value', () => {
    const saved = ['DATABASE_URL', 'API_KEY'];
    assert.deepEqual(askedNames(['database_url', ' DATABASE_URL ', 'API_KEY'], saved), { names: ['DATABASE_URL', 'API_KEY'] });
    const r = askedNames(['API_KEY', 'NOPE'], saved);
    assert.ok('error' in r && /Not saved: NOPE\./.test(r.error) && !/DATABASE_URL/.test(r.error));
    assert.ok('error' in askedNames([' '], saved));
  });
});

const DB = 'postgres://app:s3cr%2Bet99@db.local/x?a=(1)';
describe('hiding values', () => {
  const hide = hider({ DATABASE_URL: DB, KEY: '$2a$10.abc' });
  test('the whole value, a password on its own, special characters', () => {
    assert.equal(hide(`url=${DB}; key=$2a$10.abc!`), 'url=[DATABASE_URL hidden]; key=[KEY hidden]!');
    assert.equal(hide('auth failed for s3cr%2Bet99 / s3cr+et99'), 'auth failed for [DATABASE_URL hidden] / [DATABASE_URL hidden]');
    assert.equal(hide('nothing here'), 'nothing here');
  });
  test('broken over lines by PowerShell', () => assert.equal(hide(`x ${DB.slice(0, 9)}\r\n   ${DB.slice(9)} y`), 'x [DATABASE_URL hidden] y'));
  test('a key file, whole or by line', () => {
    const pem = '-----BEGIN KEY-----\nAAAABBBBCCCCDDDD\nEEEEFFFFGGGGHHHH\n-----END KEY-----\n';
    const h = hider({ PEM: pem });
    assert.ok(!/AAAA|EEEE/.test(h(`a\n${pem}b`)));
    assert.equal(h('line EEEEFFFFGGGGHHHH'), 'line [PEM hidden]');
  });
});

describe('hiding in a stream', () => {
  const run = (env: Record<string, string>, parts: string[]) => {
    const got: string[] = [];
    const s = streamHider(env, (t) => got.push(t));
    parts.forEach((p) => s.push(p));
    s.end();
    return got.join('');
  };
  test('every way to cut the text gives the same, with nothing lost', () => {
    for (const [env, text] of [
      [{ A: 'abcabcab' }, 'x abcabcab y abcab z abcabcab'],
      [{ DATABASE_URL: DB }, `connect ${DB}\nfailed for s3cr+et99\n`],
      [{ A: 'secret-one', B: 'one-secret-two' }, 'secret-one-secret-two secret-one'],
    ] as [Record<string, string>, string][]) {
      for (let i = 0; i <= text.length; i++)
        for (let j = i; j <= text.length; j++) {
          const out = run(env, [text.slice(0, i), text.slice(i, j), text.slice(j)]);
          for (const v of Object.values(env)) assert.ok(!out.includes(v), `${i},${j}: ${out}`);
          if (!('B' in env)) assert.equal(out, hider(env)(text), `${i},${j}`);
        }
      const chars = run(env, [...text]);
      for (const v of Object.values(env)) assert.ok(!chars.includes(v), chars);
    }
  });
  test('without secrets text passes straight through', () => {
    const got: string[] = [];
    const s = streamHider({}, (t) => got.push(t));
    s.push('a');
    assert.deepEqual(got, ['a']);
  });
});

test('long values: hidden across line breaks, and fast', () => {
  const long = Array.from({ length: 12_000 }, (_, i) => String.fromCharCode(97 + ((i * 7) % 26))).join('');
  const hide = hider({ BIG: long });
  assert.equal(hide(`a ${long} b`), 'a [BIG hidden] b');
  assert.equal(hide(`a\n${long.replace(/(.{118})/g, '$1\r\n  ')}\nb`), 'a\n[BIG hidden]\nb');
  const pem = `-----BEGIN KEY-----\n${'QUJD'.repeat(16)}\nshort\n-----END KEY-----`;
  assert.equal(hider({ PEM: pem })(`x ${pem.replace(/\n/g, '\r\n')} y`), 'x [PEM hidden] y');
  const out = `${long.slice(0, 11_999)}!\n`.repeat(100);
  const t0 = performance.now();
  assert.equal(hide(out), out);
  assert.ok(performance.now() - t0 < 1000, `${performance.now() - t0} ms`);
});

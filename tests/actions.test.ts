// Yetkisiz admin işlemi regresyon testi.
// Server action'lar Next.js çalışma ortamı dışında yüklenemediği için kaynak kod üzerinden doğrulanır:
// herkese açık giriş/çıkış dışındaki her action, gövdesinin başında admin() kapısından geçmelidir.
// admin() kapısının kendisi oturum belirtecini rolüyle doğrular (bkz. utils.test.ts: oyuncu belirteci admin sayılmaz).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const SOURCE = readFileSync(new URL('../app/actions.ts', import.meta.url), 'utf8');
const PUBLIC = ['playerLogin', 'adminLogin', 'logout'];

test('oyuncu admin işlemi yapamaz: tüm admin action\'ları sunucuda admin() kontrolünden geçer', () => {
  const actions = [...SOURCE.matchAll(/export async function (\w+)\(/g)].map((m) => m[1]);
  const adminActions = actions.filter((a) => !PUBLIC.includes(a));
  assert.deepEqual(adminActions.sort(), ['createMatch', 'saveRoster', 'setMatchStatus', 'setResult', 'togglePlayer', 'updateMatchDate']);
  for (const name of adminActions) {
    const start = SOURCE.indexOf(`export async function ${name}(`);
    const end = SOURCE.indexOf('\nexport ', start + 1);
    const body = SOURCE.slice(start, end === -1 ? undefined : end);
    const firstStatements = body.slice(body.indexOf('{') + 1, body.indexOf('return admin(') + 1);
    assert.ok(body.includes('return admin('), `${name} admin() kullanmıyor`);
    // admin() çağrısından önce veritabanına dokunulmamalı.
    assert.ok(!/db\(\)/.test(firstStatements), `${name} admin() kontrolünden önce veritabanına erişiyor`);
  }
  // admin() kapısı oturumdaki admin rolünü kontrol eder ve yetkisizse hiçbir işlem yapmadan döner.
  assert.match(SOURCE, /if \(!\(await getViewer\(\)\)\.admin\) return \{ error: 'Bu işlem için admin girişi gerekir\.' \};\s*try \{\s*await fn\(\);/);
});

test('service role anahtarı istemciye açılmaz', () => {
  const files = ['lib/db.ts', '.env.example', 'components/client.tsx', 'app/layout.tsx'].map((f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
  for (const src of files) assert.ok(!/NEXT_PUBLIC_\w*(SUPABASE|SERVICE|SECRET|KEY)/.test(src.replace(/#.*$/gm, '')));
  // İstemci bileşenleri veritabanı veya oturum modüllerini içe aktarmaz.
  assert.ok(!/@\/lib\/(db|session|crypto)/.test(files[2]));
});

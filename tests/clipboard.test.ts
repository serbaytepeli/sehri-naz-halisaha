// PR #6: pano uyumluluğu. Sahte (mock) tarayıcı panosuyla copyMessage/startCopy davranışı.
// Gerçek tarayıcı testleri (Chromium ve WebKitGTK) ayrıca yapıldı; bkz. PR açıklaması.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canShareNatively, copyMessage, shareNatively, startCopy, type ClipboardEnv } from '../lib/clipboard.ts';
import { attendanceMessage, missingMessage, resultMessage, rosterMessage } from '../lib/share.ts';

const DATE = '2026-12-23T19:00:00Z';
const later = <T>(value: T, ms = 20) => new Promise<T>((r) => setTimeout(() => r(value), ms));
const failLater = (msg: string, ms = 20) => new Promise<string>((_, reject) => setTimeout(() => reject(new Error(msg)), ms));
const notAllowed = () => Promise.reject(Object.assign(new Error('The request is not allowed'), { name: 'NotAllowedError' }));

/**
 * Sahte pano. calls: hangi API'nin çağrıldığı ve çağrının senkron (tıklama içinde) olup olmadığı.
 * clipboard: panoya gerçekten yazılan metin (yazım başarılıysa).
 */
function fakeEnv(opts: { write?: 'ok' | 'reject' | 'hang' | 'none'; writeText?: 'ok' | 'reject' | 'none'; item?: boolean; clipboard?: boolean; exec?: boolean } = {}) {
  const state = { clipboard: null as string | null, calls: [] as string[], sync: true };
  class FakeItem {
    items: Record<string, Promise<Blob>>;
    constructor(items: Record<string, Promise<Blob>>) {
      this.items = items;
    }
  }
  const write = async (items: FakeItem[]) => {
    state.calls.push(`write:${state.sync ? 'sync' : 'async'}`);
    if (opts.write === 'reject') return notAllowed();
    if (opts.write === 'hang') return new Promise<void>(() => {});
    const blob = await items[0].items['text/plain'];
    assert.equal(blob.type, 'text/plain');
    state.clipboard = await blob.text();
  };
  const writeText = async (t: string) => {
    state.calls.push(`writeText:${state.sync ? 'sync' : 'async'}`);
    if (opts.writeText === 'reject') return notAllowed();
    state.clipboard = t;
  };
  const env: ClipboardEnv = {
    navigator:
      opts.clipboard === false
        ? {}
        : { clipboard: { ...(opts.write !== 'none' && { write: write as unknown as Clipboard['write'] }), ...(opts.writeText !== 'none' && { writeText }) } },
    ...(opts.item !== false && { ClipboardItem: FakeItem as unknown as ClipboardEnv['ClipboardItem'] }),
    document: {
      body: { appendChild: () => {} } as unknown as HTMLElement,
      createElement: (() => {
        const el = { value: '', style: {}, setAttribute() {}, select() {}, remove() {} };
        return el;
      }) as unknown as Document['createElement'],
      execCommand: ((cmd: string) => {
        state.calls.push(`execCommand:${cmd}:${state.sync ? 'sync' : 'async'}`);
        if (opts.exec) state.clipboard = 'execCommand';
        return !!opts.exec;
      }) as Document['execCommand'],
    },
  };
  /** Tıklama işleyicisi: copyMessage senkron çağrılır; işleyici bitince "sync" kapanır (kullanıcı etkinleştirmesi biter). */
  const click = (source: string | Promise<string>, timeoutMs?: number) => {
    state.sync = true;
    const result = copyMessage(source, env, timeoutMs);
    state.sync = false;
    return result;
  };
  return { env, state, click };
}

test('başarılı kopyalama: hazır metin writeText ile tıklama içinde (senkron) yazılır', async () => {
  const { state, click } = fakeEnv();
  const r = await click('Merhaba ŞĞÜ ⚽\nikinci satır');
  assert.deepEqual(r, { status: 'copied', text: 'Merhaba ŞĞÜ ⚽\nikinci satır' });
  assert.equal(state.clipboard, 'Merhaba ŞĞÜ ⚽\nikinci satır');
  assert.deepEqual(state.calls, ['writeText:sync']);
});

test('sunucudan gelen mesaj: ClipboardItem + Promise<Blob> tıklama içinde başlatılır, metin gelince panoya yazılır', async () => {
  const { state, click } = fakeEnv();
  const server = later('⚽ *ŞEHRİ NAZ HALISAHA GRUBU*\n7. ❌ BOŞ', 50);
  const r = await click(server);
  assert.deepEqual(state.calls, ['write:sync'], 'pano çağrısı sunucu yanıtından ÖNCE, senkron yapıldı (Safari)');
  assert.deepEqual(r, { status: 'copied', text: '⚽ *ŞEHRİ NAZ HALISAHA GRUBU*\n7. ❌ BOŞ' });
  assert.equal(state.clipboard, '⚽ *ŞEHRİ NAZ HALISAHA GRUBU*\n7. ❌ BOŞ');
});

test('eski davranış (regresyon): sunucu yanıtı beklendikten sonra yapılan writeText senkron değildir', async () => {
  // Önceki kod: msg = await fresh(); navigator.clipboard.writeText(msg). Bu çağrı tıklama işleyicisi bittikten sonra
  // yapılır; WebKit'te yanıt ~5 sn'yi aşınca NotAllowedError (gerçek WebKitGTK 2.52 ile doğrulandı).
  const { env, state } = fakeEnv();
  state.sync = true;
  const old = (async () => env.navigator!.clipboard!.writeText!(await later('x')))();
  state.sync = false;
  await old;
  assert.deepEqual(state.calls, ['writeText:async']);
});

test('ClipboardItem yoksa (eski tarayıcı): metin gelince writeText denenir', async () => {
  const { state, click } = fakeEnv({ item: false });
  const r = await click(later('mesaj'));
  assert.deepEqual(r, { status: 'copied', text: 'mesaj' });
  assert.deepEqual(state.calls, ['writeText:async']);
});

test('ClipboardItem reddedilirse (Promise desteklemeyen tarayıcı): writeText yedeği; o da reddedilirse copy-failed', async () => {
  const a = fakeEnv({ write: 'reject' });
  assert.deepEqual(await a.click(later('mesaj')), { status: 'copied', text: 'mesaj' });
  assert.deepEqual(a.state.calls, ['write:sync', 'writeText:async']);
  const b = fakeEnv({ write: 'reject', writeText: 'reject' });
  assert.deepEqual(await b.click(later('mesaj')), { status: 'copy-failed', text: 'mesaj' }, 'yanlış başarı bildirimi yok');
  assert.equal(b.state.clipboard, null);
});

test('Clipboard API reddi (hazır metin): copy-failed, metin elle kopyalama için döner', async () => {
  const { state, click } = fakeEnv({ writeText: 'reject' });
  assert.deepEqual(await click('hazır mesaj'), { status: 'copy-failed', text: 'hazır mesaj' });
  assert.equal(state.clipboard, null);
});

test('Clipboard API yok: sunucu mesajı hazırlanır ama kopyalanamaz; yeni tıklamayla tekrar deneme execCommand ile kopyalar', async () => {
  const { state, click } = fakeEnv({ clipboard: false, exec: true });
  const first = await click(later('sunucu mesajı'));
  assert.deepEqual(first, { status: 'copy-failed', text: 'sunucu mesajı' }, 'mesaj hazır, kopyalanmadı');
  assert.equal(state.clipboard, null);
  // Tekrar dene: hazırlanan metin yeni kullanıcı hareketinde doğrudan (senkron) kopyalanır.
  const retry = await click(first.status === 'copy-failed' ? first.text : '');
  assert.deepEqual(retry, { status: 'copied', text: 'sunucu mesajı' });
  assert.deepEqual(state.calls, ['execCommand:copy:sync']);
});

test('Clipboard API yok ve execCommand da başarısız: copy-failed (elle kopyalama yedeği)', async () => {
  const { click } = fakeEnv({ clipboard: false, exec: false });
  assert.deepEqual(await click('metin'), { status: 'copy-failed', text: 'metin' });
});

test('yanıt vermeyen pano (Chromium izinsiz yazımı bekletebilir): süre dolunca copy-failed, sonsuza kadar beklemez', { timeout: 2000 }, async () => {
  const { click } = fakeEnv({ write: 'hang' });
  const start = Date.now();
  const r = await click(later('mesaj', 5), 100);
  assert.deepEqual(r, { status: 'copy-failed', text: 'mesaj' });
  assert.ok(Date.now() - start < 1000);
});

test('sunucu mesaj üretemedi: prepare-failed (pano hatasından ayrı); pano yazımı başarılı görünse bile "kopyalandı" denmez', async () => {
  const a = fakeEnv();
  assert.deepEqual(await a.click(failLater('Yalnızca başlamamış, planlanmış maçın kadrosu paylaşılabilir.')), {
    status: 'prepare-failed',
    error: 'Yalnızca başlamamış, planlanmış maçın kadrosu paylaşılabilir.',
  });
  assert.equal(a.state.clipboard, null);
  // Sunucu hatası pano hatasıyla karışmaz (pano da reddetse sonuç prepare-failed).
  const b = fakeEnv({ write: 'reject', writeText: 'reject' });
  assert.equal((await b.click(failLater('Bu işlem için admin girişi gerekir.'))).status, 'prepare-failed');
  // ClipboardItem yolunda işlenmeyen promise reddi oluşmaz.
  let unhandled = false;
  const onUnhandled = () => (unhandled = true);
  process.on('unhandledRejection', onUnhandled);
  await fakeEnv({ write: 'reject' }).click(failLater('hata'));
  await later(null, 30);
  process.off('unhandledRejection', onUnhandled);
  assert.equal(unhandled, false);
});

test('dört mesaj türü panoya birebir kopyalanır (Türkçe karakter, emoji, satır sonu, *kalın*)', async () => {
  const messages = [
    attendanceMessage({ id: 1, date: DATE, name: 'Çağrı Öztürk', from: 'BLUE', blue: 6, orange: 7 }),
    rosterMessage({ id: 1, date: DATE, blue: ['A B'], orange: ['C D'], subs: [] }),
    missingMessage({ id: 1, date: DATE, blue: ['Şükrü Ağ'], orange: [], subs: ['Ümit İğde'] }),
    resultMessage({ id: 1, date: DATE, result: 'DRAW' }),
  ];
  for (const [i, text] of messages.entries()) {
    // Katılım ve sonuç: hazır metin (işlem yanıtından). Kadrolar: sunucudan (Promise).
    const { state, click } = fakeEnv();
    const r = await click(i === 1 || i === 2 ? later(text) : text);
    assert.deepEqual(r, { status: 'copied', text });
    assert.equal(state.clipboard, text);
  }
});

test('eşzamanlı değişiklik: her kopyalama sunucudan en son kayıtlı kadroyu alır, önceki mesaj tekrar kullanılmaz', async () => {
  // shareRoster benzeri: her çağrıda "veritabanındaki" güncel kadrodan mesaj üretir.
  const db = { blue: ['A', 'B', 'C', 'D', 'E', 'F', 'G'], orange: ['H', 'I', 'J', 'K', 'L', 'M', 'N'] };
  const shareRoster = () =>
    later(db.blue.length === 7 && db.orange.length === 7 ? rosterMessage({ id: 3, date: DATE, ...db, subs: [] }) : missingMessage({ id: 3, date: DATE, ...db, subs: [] }));
  const { state, click } = fakeEnv();
  await click(shareRoster());
  assert.match(state.clipboard!, /KADROLAR HAZIR!/);
  db.blue = db.blue.filter((n) => n !== 'C'); // bir oyuncu "gelemeyeceğim" dedi
  await click(shareRoster());
  assert.match(state.clipboard!, /\*MAVİ TAKIM \(6\/7\)\*[\s\S]*7\. ❌ BOŞ[\s\S]*Toplam 1 oyuncuya/);
  assert.ok(!state.clipboard!.includes('C\n'));
});

test('startCopy: hazır metinde API yoksa execCommand senkron; hiçbir yol yoksa reddedilir', async () => {
  const ok = fakeEnv({ clipboard: false, exec: true });
  await startCopy('x', ok.env);
  const none = fakeEnv({ clipboard: false, exec: false });
  await assert.rejects(startCopy('x', none.env), /Pano bu tarayıcıda kullanılamıyor/);
  await assert.rejects(startCopy(later('x'), none.env), /Pano bu tarayıcıda kullanılamıyor/);
});

/* ---------------- PR #7: sistemin paylaşım menüsü (Web Share API), sahte navigator ---------------- */

const shareEnv = (behaviour: 'ok' | 'abort' | 'denied' | 'throw', canShare?: boolean) => {
  const calls: { data: ShareData; sync: boolean }[] = [];
  const state = { sync: true };
  const share = (data: ShareData) => {
    calls.push({ data, sync: state.sync });
    if (behaviour === 'throw') throw new TypeError('bad data');
    if (behaviour === 'abort') return Promise.reject(new DOMException('Share canceled', 'AbortError'));
    if (behaviour === 'denied') return Promise.reject(new DOMException('Must be handling a user gesture', 'NotAllowedError'));
    return later(undefined);
  };
  const env = { navigator: { share, ...(canShare !== undefined && { canShare: () => canShare }) } };
  const click = (text: string) => {
    state.sync = true;
    const r = shareNatively(text, env);
    state.sync = false;
    return r;
  };
  return { env, calls, click };
};

test('paylaşım menüsü: destek varsa hazırlanan metinle tıklama içinde (senkron) açılır; yalnızca text gönderilir', async () => {
  const text = missingMessage({ id: 1, date: DATE, blue: ['Şükrü Ağ'], orange: [], subs: [] });
  const { calls, click } = shareEnv('ok');
  assert.equal(await click(text), 'shared');
  assert.deepEqual(calls, [{ data: { text }, sync: true }]);
});

test('paylaşım menüsü: kullanıcı kapatırsa (AbortError) "cancelled" — hata değil', async () => {
  assert.equal(await shareEnv('abort').click('m'), 'cancelled');
});

test('paylaşım menüsü: izin/başka hata "failed"; senkron fırlatma da yakalanır', async () => {
  assert.equal(await shareEnv('denied').click('m'), 'failed');
  assert.equal(await shareEnv('throw').click('m'), 'failed');
});

test('paylaşım menüsü desteklenmiyor: navigator.share yok veya canShare false → "unsupported", çağrı yapılmaz', async () => {
  assert.equal(canShareNatively('m', { navigator: {} }), false);
  assert.equal(canShareNatively('m', {}), false);
  assert.equal(await shareNatively('m', { navigator: {} }), 'unsupported');
  const no = shareEnv('ok', false);
  assert.equal(canShareNatively('m', no.env), false);
  assert.equal(await no.click('m'), 'unsupported');
  assert.equal(no.calls.length, 0);
  assert.equal(canShareNatively('m', shareEnv('ok', true).env), true);
});

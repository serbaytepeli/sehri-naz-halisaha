// Oyuncu kartı: saf fonksiyonlar (genel ortalama, doğrulama, etkin puanlar, form). Veritabanı veya Next.js bağımlılığı yok;
// sunucu, istemci ve testler aynı kuralları kullanır. Aynı kurallar veritabanında da uygulanır (0006_player_cards.sql).
import type { Result, Team } from './utils.ts';

export type Position = 'GK' | 'DEF' | 'MID' | 'FWD' | 'ALL';
export type Foot = 'RIGHT' | 'LEFT' | 'BOTH';
export const OUTFIELD_SKILLS = ['speed', 'shooting', 'passing', 'defending', 'attacking', 'stamina', 'technique'] as const;
export const GK_SKILLS = ['reflexes', 'positioning', 'one_on_one', 'handling', 'distribution'] as const;
export const ALL_SKILLS = [...OUTFIELD_SKILLS, ...GK_SKILLS] as const;
export type Skill = (typeof ALL_SKILLS)[number];
export type SkillValues = Partial<Record<Skill, number | null>>;

export const POSITIONS: Position[] = ['GK', 'DEF', 'MID', 'FWD', 'ALL'];
export const POSITION_TEXT: Record<Position, string> = { GK: 'Kaleci', DEF: 'Defans', MID: 'Orta Saha', FWD: 'Forvet', ALL: 'Her Yerde Oynar' };
export const POSITION_ICON: Record<Position, string> = { GK: '🧤', DEF: '🛡️', MID: '⚽', FWD: '🎯', ALL: '🔁' };
export const FEET: Foot[] = ['RIGHT', 'LEFT', 'BOTH'];
export const FOOT_TEXT: Record<Foot, string> = { RIGHT: 'Sağ', LEFT: 'Sol', BOTH: 'Her İkisi' };
export const SKILL_TEXT: Record<Skill, string> = {
  speed: 'Hız',
  shooting: 'Şut',
  passing: 'Pas',
  defending: 'Savunma',
  attacking: 'Hücum',
  stamina: 'Kondisyon',
  technique: 'Teknik',
  reflexes: 'Refleks',
  positioning: 'Pozisyon Alma',
  one_on_one: 'Bire Bir Kurtarış',
  handling: 'Top Tutma',
  distribution: 'Ayakla Oyun',
};

/** Mevkiye göre değerlendirilen beceriler: kaleci kaleci becerileriyle, diğerleri saha becerileriyle. */
export const skillsFor = (primary: Position): readonly Skill[] => (primary === 'GK' ? GK_SKILLS : OUTFIELD_SKILLS);

/** Mevkiye göre ağırlıklar (her mevki için toplam 100). "Her Yerde Oynar" ALL sütununu kullanır. */
export const WEIGHTS: Record<Position, Partial<Record<Skill, number>>> = {
  DEF: { speed: 10, shooting: 5, passing: 15, defending: 35, attacking: 5, stamina: 20, technique: 10 },
  MID: { speed: 10, shooting: 10, passing: 25, defending: 10, attacking: 10, stamina: 15, technique: 20 },
  FWD: { speed: 15, shooting: 25, passing: 10, defending: 5, attacking: 25, stamina: 10, technique: 10 },
  ALL: { speed: 15, shooting: 10, passing: 15, defending: 15, attacking: 15, stamina: 15, technique: 15 },
  GK: { reflexes: 30, positioning: 25, one_on_one: 20, handling: 15, distribution: 10 },
};

export const validSkillValue = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 10;

/**
 * Genel ortalama (100 üzerinden): round(Σ beceri × ağırlık / 10). Etkin (admin kalibrasyonu uygulanmış) değerlerle
 * hesaplanır. Mevkinin becerilerinden biri eksik veya geçersizse null (yanıltıcı puan gösterilmez). İstemciden gelen
 * ortalamaya hiçbir zaman güvenilmez; her gösterimde buradan hesaplanır.
 */
export function overallRating(primary: Position | null | undefined, values: SkillValues): number | null {
  if (!primary || !POSITIONS.includes(primary)) return null;
  let sum = 0;
  for (const skill of skillsFor(primary)) {
    const v = values[skill];
    if (!validSkillValue(v)) return null;
    sum += v * (WEIGHTS[primary][skill] ?? 0);
  }
  return Math.round(sum / 10);
}

/** Kendi değerlendirme rehberi (cesaret kırıcı ifade yok). */
export function skillGuide(v: number | null | undefined): string {
  if (!validSkillValue(v)) return 'Henüz seçilmedi.';
  if (v <= 2) return 'Geliştirmem gereken bir özellik.';
  if (v <= 4) return 'Bu konuda biraz zorlanıyorum.';
  if (v <= 6) return 'Ortalama seviyedeyim.';
  if (v <= 8) return 'Güçlü olduğum bir özellik.';
  return 'En iyi olduğum özelliklerden biri.';
}

/** Herkese açık kart: yalnızca etkin puanlar (player_cards_public görünümü). Kalibrasyon bilgisi içermez. */
export type PublicCard = {
  player_id: number;
  nickname: string | null;
  jersey_number: number | null;
  primary_position: Position | null;
  secondary_position: Position | null;
  preferred_foot: Foot | null;
  skills: SkillValues;
  completed: boolean;
};

/** Kart tamam mı: mevki, ayak ve mevkinin tüm becerileri dolu (veritabanındaki completed ile aynı kural). */
export const isComplete = (c: Pick<PublicCard, 'primary_position' | 'preferred_foot' | 'skills'>) =>
  !!c.preferred_foot && overallRating(c.primary_position, c.skills) !== null;

/** Etkin değer: admin değeri varsa o, yoksa oyuncunun değeri. */
export const effective = (self: number | null | undefined, admin: number | null | undefined): number | null => admin ?? self ?? null;

/* ---------- Form girdisi doğrulama (sunucuda; istemci aynı kuralları gösterir) ---------- */

/** Lakap: boşluklar sadeleşir, en fazla 25 karakter; harf (Türkçe dahil), rakam, boşluk, ' . - kabul edilir. Boş → null. */
export function parseNickname(v: unknown): { ok: true; value: string | null } | { ok: false } {
  if (v === null || v === undefined) return { ok: true, value: null };
  if (typeof v !== 'string') return { ok: false };
  const s = v.trim().replace(/\s+/g, ' ');
  if (!s) return { ok: true, value: null };
  return [...s].length <= 25 && /^[\p{L}\p{N}' .-]+$/u.test(s) ? { ok: true, value: s } : { ok: false };
}

/** Forma numarası: boş → null; 1-99 tam sayı. */
export function parseJersey(v: unknown): { ok: true; value: number | null } | { ok: false } {
  if (v === null || v === undefined || v === '') return { ok: true, value: null };
  if (typeof v !== 'string' || !/^[1-9]\d?$/.test(v)) return { ok: false };
  return { ok: true, value: Number(v) };
}

export const parsePosition = (v: unknown): Position | null => (typeof v === 'string' && (POSITIONS as string[]).includes(v) ? (v as Position) : null);
export const parseFoot = (v: unknown): Foot | null => (typeof v === 'string' && (FEET as string[]).includes(v) ? (v as Foot) : null);

/** Beceri değeri: '' → null (puan verilmedi), '1'..'10' → sayı, diğer her şey geçersiz (undefined). */
export function parseSkill(v: unknown): number | null | undefined {
  if (v === '' || v === null || v === undefined) return null;
  if (typeof v !== 'string' || !/^([1-9]|10)$/.test(v)) return undefined;
  return Number(v);
}

export type CardInput = {
  nickname: string | null;
  jersey: number | null;
  primary: Position;
  secondary: Position | null;
  foot: Foot;
  skills: Partial<Record<Skill, number | null>>;
};

/**
 * Oyuncu kartı formu. Yalnızca seçilen mevkinin becerileri okunur (s_<beceri>); diğer alanlar (ör. ortalama, admin değeri,
 * oyuncu id'si) hiç okunmaz: korunan alanlar formdan atanamaz. Hata varsa Türkçe mesaj döner.
 */
export function parseCardForm(get: (key: string) => unknown): CardInput | string {
  const nickname = parseNickname(get('nickname'));
  if (!nickname.ok) return 'Lakap en fazla 25 karakter olmalı ve yalnızca harf, rakam, boşluk, nokta, kesme ve tire içermelidir.';
  const jersey = parseJersey(get('jersey'));
  if (!jersey.ok) return 'Forma numarası 1 ile 99 arasında bir tam sayı olmalıdır.';
  const primary = parsePosition(get('primary'));
  if (!primary) return 'Ana mevkini seç.';
  const rawSecondary = get('secondary');
  const secondary = rawSecondary === '' || rawSecondary === null || rawSecondary === undefined ? null : parsePosition(rawSecondary);
  if (secondary === null && rawSecondary !== '' && rawSecondary !== null && rawSecondary !== undefined) return 'Geçersiz alternatif mevki.';
  if (secondary === primary) return 'Alternatif mevki ana mevkiden farklı olmalıdır.';
  const foot = parseFoot(get('foot'));
  if (!foot) return 'Tercih ettiğin ayağı seç.';
  const skills: CardInput['skills'] = {};
  for (const skill of skillsFor(primary)) {
    const v = parseSkill(get(`s_${skill}`));
    if (v === undefined) return 'Beceri puanları 1 ile 10 arasında tam sayı olmalıdır.';
    skills[skill] = v;
  }
  return { nickname: nickname.value, jersey: jersey.value, primary, secondary, foot, skills };
}

/** Admin kalibrasyon formu: o_<beceri> = '' (admin değeri yok) veya 1-10. Yalnızca gönderilen beceriler değişir. */
export function parseOverrides(get: (key: string) => unknown, skills: readonly Skill[]): Partial<Record<Skill, number | null>> | string {
  const out: Partial<Record<Skill, number | null>> = {};
  for (const skill of skills) {
    const raw = get(`o_${skill}`);
    if (raw === null || raw === undefined) continue; // gönderilmeyen beceri değişmez
    const v = parseSkill(raw);
    if (v === undefined) return 'Kalibrasyon değerleri 1 ile 10 arasında tam sayı olmalıdır.';
    out[skill] = v;
  }
  return out;
}

/* ---------- İstatistik ve form ---------- */

export type FormLetter = 'G' | 'M' | 'B';
export const FORM_TEXT: Record<FormLetter, string> = { G: 'Galibiyet', M: 'Mağlubiyet', B: 'Beraberlik' };

/** Oyuncunun takımına göre maç sonucu. Yalnızca Mavi/Turuncu (oynayan) için; yedek/gelemeyecek → null. */
export function outcome(team: Team, result: Result | null): FormLetter | null {
  if ((team !== 'BLUE' && team !== 'ORANGE') || !result) return null;
  return result === 'DRAW' ? 'B' : result === team ? 'G' : 'M';
}

/** Son 5 maç (yeniden eskiye): yalnızca sonucu girilmiş tamamlanmış maçlarda oynanan (Mavi/Turuncu) maçlar. */
export function recentForm(rows: { team: Team; result: Result | null; match_date: string }[], n = 5): FormLetter[] {
  return [...rows]
    .sort((a, b) => new Date(b.match_date).getTime() - new Date(a.match_date).getTime())
    .map((r) => outcome(r.team, r.result))
    .filter((x): x is FormLetter => x !== null)
    .slice(0, n);
}

/** Baş harfler (Türkçe büyük harf): "Serbay Tepeli" → "ST". */
export const initials = (first: string, last: string) =>
  `${[...first.trim()][0] ?? ''}${[...last.trim()][0] ?? ''}`.toLocaleUpperCase('tr');

/** Türkçe alfabetik sıralama. */
export const byName = <T extends { first_name: string; last_name: string; id: number }>(a: T, b: T) =>
  `${a.first_name} ${a.last_name}`.localeCompare(`${b.first_name} ${b.last_name}`, 'tr') || a.id - b.id;

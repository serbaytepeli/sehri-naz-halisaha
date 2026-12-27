'use client';

import Link from 'next/link';
import { useState } from 'react';
import { calibratePlayer, savePlayerCard } from '@/app/actions';
import { CardHeader } from '@/components/cards';
import { Form } from '@/components/client';
import {
  effective,
  FEET,
  FOOT_TEXT,
  overallRating,
  POSITION_ICON,
  POSITION_TEXT,
  POSITIONS,
  SKILL_TEXT,
  skillGuide,
  skillsFor,
  type Foot,
  type Position,
  type Skill,
  type SkillValues,
} from '@/lib/cards';

/* ---------- Oyuncunun kendi kartı ---------- */

type OwnCardProps = {
  first: string;
  last: string;
  nickname: string | null;
  jersey: number | null;
  primary: Position | null;
  secondary: Position | null;
  foot: Foot | null;
  version: number;
  /** Etkin değerler (kalibre edilmiş becerilerde son değer; asıl değer gönderilmez). */
  values: SkillValues;
  /** Değiştirilemeyen beceriler (açıklama gösterilmez). */
  locked: Skill[];
};

/**
 * Oyuncu kartı düzenleyicisi: tüm alanlar ve önizleme. Ortalama istemcide yalnızca önizleme içindir; sunucu
 * ortalama almaz, her gösterimde kendisi hesaplar. Kayıttan sonra sayfa yenilenince alanlar (key=version) güncellenir.
 */
export function CardEditor(props: OwnCardProps) {
  return (
    <Form action={savePlayerCard} className="space-y-4">
      <CardFields key={props.version} {...props} />
    </Form>
  );
}

function CardFields({ first, last, nickname: n0, jersey: j0, primary: p0, secondary: s0, foot: f0, version, values: v0, locked }: OwnCardProps) {
  const [nickname, setNickname] = useState(n0 ?? '');
  const [jersey, setJersey] = useState(j0 ? String(j0) : '');
  const [primary, setPrimary] = useState<Position | ''>(p0 ?? '');
  const [secondary, setSecondary] = useState<Position | ''>(s0 ?? '');
  const [foot, setFoot] = useState<Foot | ''>(f0 ?? '');
  const [values, setValues] = useState<SkillValues>(v0);
  const skills = primary ? skillsFor(primary) : [];
  const missing = skills.filter((s) => !values[s]).length;
  const jerseyOk = jersey === '' || /^[1-9]\d?$/.test(jersey);

  return (
    <>
      <input type="hidden" name="version" value={version} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="label">Lakap (isteğe bağlı)</span>
          <input name="nickname" value={nickname} onChange={(e) => setNickname(e.target.value)} maxLength={25} className="input" autoComplete="off" />
          <span className="mt-1 block text-xs text-gray-500">{[...nickname.trim()].length}/25</span>
        </label>
        <label className="block">
          <span className="label">Forma Numarası (isteğe bağlı)</span>
          <input
            name="jersey"
            value={jersey}
            onChange={(e) => setJersey(e.target.value.replace(/\D/g, '').slice(0, 2))}
            inputMode="numeric"
            pattern="[1-9][0-9]?"
            placeholder="1-99"
            className="input"
            aria-invalid={!jerseyOk}
          />
          {!jerseyOk && <span className="mt-1 block text-xs text-red-600">Forma numarası 1 ile 99 arasında olmalıdır.</span>}
        </label>
      </div>

      <fieldset>
        <legend className="label">Ana Mevki</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {POSITIONS.map((p) => (
            <Choice key={p} name="primary" value={p} checked={primary === p} onChange={() => { setPrimary(p); if (secondary === p) setSecondary(''); }}>
              {POSITION_ICON[p]} {POSITION_TEXT[p]}
            </Choice>
          ))}
        </div>
      </fieldset>

      <label className="block">
        <span className="label">Alternatif Mevki (isteğe bağlı)</span>
        <select name="secondary" value={secondary} onChange={(e) => setSecondary(e.target.value as Position | '')} className="input">
          <option value="">Yok</option>
          {POSITIONS.filter((p) => p !== primary).map((p) => (
            <option key={p} value={p}>
              {POSITION_ICON[p]} {POSITION_TEXT[p]}
            </option>
          ))}
        </select>
      </label>

      <fieldset>
        <legend className="label">Tercih Edilen Ayak</legend>
        <div className="grid grid-cols-3 gap-2">
          {FEET.map((f) => (
            <Choice key={f} name="foot" value={f} checked={foot === f} onChange={() => setFoot(f)}>
              {FOOT_TEXT[f]}
            </Choice>
          ))}
        </div>
      </fieldset>

      {primary ? (
        <fieldset className="space-y-3">
          <legend className="font-bold">{primary === 'GK' ? 'Kaleci Becerileri' : 'Beceriler'}</legend>
          <p className="text-sm text-gray-600">Kendini dürüstçe değerlendir: daha dengeli takımlar için kullanılır. Her beceri 1 ile 10 arasında.</p>
          {skills.map((skill) =>
            locked.includes(skill) ? (
              <div key={skill} className="rounded-xl bg-surface p-3">
                <div className="flex items-baseline justify-between text-sm">
                  <span className="font-medium">{SKILL_TEXT[skill]}</span>
                  <span className="font-bold tabular-nums">{values[skill] ?? '—'}</span>
                </div>
              </div>
            ) : (
              <SkillSlider key={skill} skill={skill} value={values[skill] ?? null} onChange={(v) => setValues((s) => ({ ...s, [skill]: v }))} />
            ),
          )}
        </fieldset>
      ) : (
        <p className="rounded-xl bg-surface p-3 text-sm text-gray-600">Becerileri puanlamak için önce ana mevkini seç.</p>
      )}

      <section aria-label="Kart önizlemesi" className="space-y-2">
        <h3 className="text-sm font-semibold text-gray-700">Önizleme</h3>
        <CardHeader
          first={first}
          last={last}
          card={{
            nickname: nickname.trim() || null,
            jersey_number: jerseyOk && jersey ? Number(jersey) : null,
            primary_position: primary || null,
            secondary_position: secondary || null,
            preferred_foot: foot || null,
            skills: values,
          }}
        />
        {primary && missing > 0 && <p className="text-sm text-gray-600">Genel ortalama için {missing} beceri daha puanla.</p>}
        {primary && !foot && <p className="text-sm text-gray-600">Tercih ettiğin ayağı seç.</p>}
      </section>

      <button className="btn w-full" disabled={!primary || !foot || !jerseyOk}>
        Kartımı Kaydet
      </button>
    </>
  );
}

/** Büyük dokunma alanlı seçim düğmesi (radio). */
function Choice({ name, value, checked, onChange, children }: { name: string; value: string; checked: boolean; onChange: () => void; children: React.ReactNode }) {
  return (
    <label
      className={`flex min-h-11 cursor-pointer items-center justify-center rounded-xl border px-2 py-2 text-center text-sm font-semibold has-focus-visible:outline-2 has-focus-visible:outline-green-800 ${
        checked ? 'border-green-800 bg-green-800 text-white' : 'border-gray-300 bg-white text-gray-800 hover:bg-gray-50'
      }`}
    >
      <input type="radio" name={name} value={value} checked={checked} onChange={onChange} className="sr-only" />
      {children}
    </label>
  );
}

/**
 * Beceri kaydırıcısı (1-10). Varsayılan değer yoktur: dokunulana kadar "Seçilmedi" görünür ve boş gönderilir.
 * Seçilen değer ve rehber metni her zaman görünür.
 */
function SkillSlider({ skill, value, onChange }: { skill: Skill; value: number | null; onChange: (v: number) => void }) {
  const id = `s_${skill}`;
  return (
    <div className="rounded-xl border border-gray-200 p-3">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="font-medium">
          {SKILL_TEXT[skill]}
        </label>
        <output htmlFor={id} className={`text-lg font-bold tabular-nums ${value ? 'text-green-800' : 'text-gray-400'}`}>
          {value ?? '—'}
        </output>
      </div>
      <input type="hidden" name={id} value={value ?? ''} />
      <input
        id={id}
        type="range"
        min={1}
        max={10}
        step={1}
        value={value ?? 5}
        onChange={(e) => onChange(Number(e.target.value))}
        onClick={(e) => onChange(Number(e.currentTarget.value))}
        aria-valuetext={value ? `${value}: ${skillGuide(value)}` : 'Seçilmedi'}
        className={`mt-2 h-11 w-full cursor-pointer accent-green-800 ${value ? '' : 'opacity-40'}`}
      />
      <div className="flex justify-between text-[11px] text-gray-400" aria-hidden="true">
        <span>1</span>
        <span>10</span>
      </div>
      <p className="text-sm text-gray-600">{value ? skillGuide(value) : 'Kaydırarak seç.'}</p>
    </div>
  );
}

/* ---------- Admin kalibrasyonu (yalnızca admin sayfasında) ---------- */

type CalibrationProps = {
  playerId: number;
  first: string;
  last: string;
  version: number;
  position: Position;
  rows: { skill: Skill; self: number | null; admin: number | null }[];
};

/** Admin kalibrasyon düzenleyicisi: oyuncunun değeri, admin değeri ve etkin değer; canlı genel ortalama önizlemesi. */
export function CalibrationEditor(props: CalibrationProps) {
  const hasOverride = props.rows.some((r) => r.admin !== null);
  return (
    <div className="space-y-4">
      <Form action={calibratePlayer} className="space-y-4">
        <CalibrationFields key={props.version} {...props} />
      </Form>
      {/* Form her zaman görünür: sıfırlama sonrası başarı mesajı kaybolmaz; kalibrasyon yoksa düğme pasif. */}
      <Form action={calibratePlayer} confirm="Bu oyuncunun tüm kalibrasyonları kaldırılacak ve oyuncunun kendi değerleri geri gelecek. Emin misiniz?">
        <input type="hidden" name="id" value={props.playerId} />
        <input type="hidden" name="version" value={props.version} />
        <input type="hidden" name="reset" value="1" />
        <button className="btn-light w-full" disabled={!hasOverride}>
          Tüm Kalibrasyonları Sıfırla
        </button>
      </Form>
    </div>
  );
}

function CalibrationFields({ playerId, version, position, rows }: CalibrationProps) {
  const self = Object.fromEntries(rows.map((r) => [r.skill, r.self])) as SkillValues;
  const [over, setOver] = useState<SkillValues>(Object.fromEntries(rows.map((r) => [r.skill, r.admin])) as SkillValues);
  const skills = skillsFor(position);
  const eff = Object.fromEntries(skills.map((s) => [s, effective(self[s], over[s])])) as SkillValues;
  const overall = overallRating(position, eff);
  const selfOverall = overallRating(position, self);

  return (
    <>
      <input type="hidden" name="id" value={playerId} />
      <input type="hidden" name="version" value={version} />
      <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200">
        {skills.map((skill) => (
          <li key={skill} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 p-3">
            <span className="font-medium">{SKILL_TEXT[skill]}</span>
            <span className="text-right text-sm tabular-nums">
              Etkin: <b>{eff[skill] ?? '—'}</b>
            </span>
            <span className="text-sm text-gray-600 tabular-nums">Oyuncu: {self[skill] ?? '—'}</span>
            <span className="flex items-center gap-2">
              <label className="sr-only" htmlFor={`o_${skill}`}>
                {SKILL_TEXT[skill]} admin değeri
              </label>
              <select
                id={`o_${skill}`}
                name={`o_${skill}`}
                value={over[skill] ?? ''}
                onChange={(e) => setOver((o) => ({ ...o, [skill]: e.target.value ? Number(e.target.value) : null }))}
                className="input min-h-10 w-20 py-1.5"
              >
                <option value="">—</option>
                {Array.from({ length: 10 }, (_, i) => i + 1).map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
              {over[skill] != null && (
                <button type="button" onClick={() => setOver((o) => ({ ...o, [skill]: null }))} className="text-sm font-medium text-green-800 underline">
                  Kaldır
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
      <p className="rounded-xl bg-surface p-3 text-sm">
        Genel ortalama: <b className="text-lg tabular-nums">{overall ?? '—'}</b>
        <span className="text-gray-600"> · Oyuncunun kendi değerleriyle: {selfOverall ?? '—'}</span>
      </p>
      <div className="grid grid-cols-2 gap-2">
        <Link href="/admin/oyuncular" className="btn-light">
          Vazgeç
        </Link>
        <button className="btn">Kaydet</button>
      </div>
    </>
  );
}

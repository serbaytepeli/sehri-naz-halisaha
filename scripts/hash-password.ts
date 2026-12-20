// Kullanım: npm run hash-password  (şifre komut satırı argümanı olmadığı için shell geçmişine düşmez)
// Çıktı, Supabase SQL Editor'da `admins.password_hash` alanına yazılır (README §7).
import { createInterface } from 'node:readline/promises';
import { hashPassword } from '../lib/crypto.ts';

const rl = createInterface({ input: process.stdin, output: process.stdout });
const password = await rl.question('Admin şifresi (en az 12 karakter): ');
rl.close();
if (password.length < 12) {
  console.error('Şifre en az 12 karakter olmalıdır.');
  process.exit(1);
}
console.log(`\n${hashPassword(password)}`);

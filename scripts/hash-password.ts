// Kullanım: npm run hash-password  (şifre ekrana yazılmaz, shell geçmişine düşmez)
import { createInterface } from 'node:readline/promises';
import { hashPassword } from '../lib/crypto.ts';

const rl = createInterface({ input: process.stdin, output: process.stdout });
const password = await rl.question('Admin şifresi (en az 12 karakter): ');
rl.close();
if (password.length < 12) {
  console.error('Şifre en az 12 karakter olmalıdır.');
  process.exit(1);
}
console.log(`\nADMIN_PASSWORD_HASH=${hashPassword(password)}`);

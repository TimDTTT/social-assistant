import crypto from 'node:crypto';
import { one, run } from './db.js';
import { hashPass } from './util.js';
const [cmd, email] = process.argv.slice(2);
if (!['reset-password', 'make-admin'].includes(cmd) || !email) { console.log('用法：npm run reset-password -- 邮箱\n或者：npm run make-admin -- 邮箱'); process.exit(1); }
const u = one('SELECT id FROM users WHERE email=?', email.trim().toLowerCase());
if (!u) { console.log('没有这个用户'); process.exit(1); }
if (cmd === 'make-admin') { run('UPDATE users SET admin=(id=?)', u.id); console.log('已设为管理员，原来的管理员不再有权限。刷新网页后生效。'); process.exit(0); }
const p = crypto.randomBytes(9).toString('base64url');
run('UPDATE users SET pass=? WHERE id=?', await hashPass(p), u.id); run('DELETE FROM sessions WHERE user_id=?', u.id);
console.log(`新密码：${p}\n请让对方用它登录。`);

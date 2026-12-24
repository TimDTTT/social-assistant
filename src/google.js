// 用 Google 账号登录（OpenID Connect 授权码流程）。只取邮箱和账号编号，不读取邮件等任何其他数据
import crypto from 'node:crypto';
import cfg from './config.js';
import { UserError } from './util.js';

export const googleReady = () => !!(cfg.google.id && cfg.google.secret);
const redirect = () => `${cfg.appUrl}/login/google/callback`;
const challenge = v => crypto.createHash('sha256').update(v).digest('base64url');
export const googleUrl = ({ state, nonce, verifier }) => 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
  client_id: cfg.google.id, redirect_uri: redirect(), response_type: 'code', scope: 'openid email', state, nonce,
  code_challenge: challenge(verifier), code_challenge_method: 'S256', prompt: 'select_account',
});
/** 令牌是直接从 Google 的 HTTPS 接口拿到的，按规范可以不验签名，但必须核对签发方、对象、有效期和 nonce */
export async function googleUser(code, { nonce, verifier }) {
  let r, d;
  try {
    r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', signal: AbortSignal.timeout(20000), body: new URLSearchParams({ code, client_id: cfg.google.id, client_secret: cfg.google.secret, redirect_uri: redirect(), grant_type: 'authorization_code', code_verifier: verifier }) });
    d = await r.json();
  } catch { throw new UserError('连不上 Google，请稍后再试', 503); }
  if (!r.ok) { console.warn('Google 登录失败', r.status, d.error); throw new UserError(d.error === 'invalid_client' ? 'Google 登录没有配置好，请联系管理员' : 'Google 登录没成功，请再试一次'); }
  let c; try { c = JSON.parse(Buffer.from(d.id_token.split('.')[1], 'base64url').toString()); } catch { c = {}; }
  const ok = ['https://accounts.google.com', 'accounts.google.com'].includes(c.iss) && c.aud === cfg.google.id && c.exp * 1000 > Date.now() && c.nonce === nonce && c.sub;
  if (!ok) throw new UserError('Google 登录没成功，请再试一次');
  if (!c.email || c.email_verified !== true) throw new UserError('这个 Google 账号的邮箱还没验证，不能用来登录');
  return { sub: String(c.sub), email: c.email.trim().toLowerCase() };
}

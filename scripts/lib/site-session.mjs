/** 登录响应和凭据只在内存里处理；请求异常只带状态码。 */
export async function login(request, email, password) {
  if (!email || !password) throw new Error('缺少账号凭据');
  const response = await request('/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }),
  });
  if (response.status !== 200) throw new Error(`登录失败（HTTP ${response.status}）`);
  const user = (await response.json()).data?.user;
  const cookie = response.headers.getSetCookie().map(value => value.split(';', 1)[0]).find(pair => /^lt_session=\S+$/.test(pair));
  if (!cookie || user?.email !== email.trim().toLowerCase()) throw new Error('账号或会话校验失败');
  return { user, cookie };
}

export function siteRequest(base) {
  return (route, options = {}) => fetch(new URL(route, base), {
    ...options, redirect: 'error', signal: AbortSignal.timeout(300_000),
  });
}

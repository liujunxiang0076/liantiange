/**
 * 登录表单（PRD 5.1）：单列、输入 48px、主按钮通栏 48px、回车提交、
 * 失败只显示一行红字（不区分邮箱/密码）、提交中禁用防重复。
 * 不置灰按钮（点后由校验拦截），避免「按钮灰着不敢点」。
 */
import { useCallback, useState } from 'react';
import type { FormEvent } from 'react';
import { apiPost, errorMessage } from '../lib/api.ts';

export interface LoginFormProps {
  /** 登录成功后的回跳地址（同站相对路径） */
  next: string;
}

export function LoginForm({ next }: LoginFormProps): JSX.Element {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (submitting) return;
      if (!email.trim() || !password) {
        setError('请填写邮箱和密码');
        return;
      }
      setSubmitting(true);
      setError(null);
      try {
        await apiPost('/api/auth/login', { email: email.trim(), password });
        const target = next && next.startsWith('/') ? next : '/';
        window.location.assign(target);
      } catch (caught) {
        setError(errorMessage(caught));
        setSubmitting(false);
      }
    },
    [email, password, submitting, next],
  );

  // method/action 是兜底：island 未水合时若走原生提交，密码不会被拼进 URL。
  return (
    <form
      onSubmit={onSubmit}
      method="post"
      action="/login"
      className="flex w-full flex-col gap-4"
      noValidate
    >
      <label className="flex flex-col gap-1">
        <span className="text-tiny text-ink-2">邮箱</span>
        <input
          type="email"
          name="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          autoComplete="email"
          inputMode="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder="you@example.com"
          className="h-[48px] w-full rounded-control border border-line bg-white px-4 text-body text-ink placeholder:text-ink-2/60 focus:border-brand focus:outline-none"
          aria-invalid={error !== null}
        />
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-tiny text-ink-2">密码</span>
        <input
          type="password"
          name="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="current-password"
          placeholder="请输入密码"
          className="h-[48px] w-full rounded-control border border-line bg-white px-4 text-body text-ink placeholder:text-ink-2/60 focus:border-brand focus:outline-none"
          aria-invalid={error !== null}
        />
      </label>

      <button
        type="submit"
        disabled={submitting}
        className="mt-2 flex h-[48px] w-full items-center justify-center rounded-control bg-brand text-body font-medium text-white transition-colors duration-press active:bg-brand-press disabled:opacity-70"
      >
        {submitting ? '登录中…' : '登录'}
      </button>

      <p className="min-h-[20px] text-aux text-wrong" role="alert" aria-live="polite">
        {error ?? ''}
      </p>
    </form>
  );
}

export default LoginForm;

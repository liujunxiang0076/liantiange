/**
 * 修改密码（PRD 5.7）：就地展开 3 个输入，逐字段行内报错；
 * 成功后其他设备 session 全部失效并提示「其他设备已退出」。
 */
import { useState } from 'react';
import type { FormEvent } from 'react';
import { PASSWORD_MIN_LENGTH } from '../shared/constants.ts';
import { ApiError, apiPost, errorMessage } from '../lib/api.ts';

interface FieldErrors {
  oldPassword?: string;
  newPassword?: string;
  confirm?: string;
}

interface ChangePasswordResponse {
  otherSessionsRevoked: number;
}

export function ChangePasswordForm(): JSX.Element {
  const [open, setOpen] = useState(false);
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [message, setMessage] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reset = (): void => {
    setOldPassword('');
    setNewPassword('');
    setConfirm('');
    setErrors({});
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const nextErrors: FieldErrors = {};
    if (!oldPassword) nextErrors.oldPassword = '请输入旧密码';
    if (newPassword.length < PASSWORD_MIN_LENGTH) {
      nextErrors.newPassword = `新密码至少 ${PASSWORD_MIN_LENGTH} 位`;
    }
    if (confirm !== newPassword) nextErrors.confirm = '两次输入不一致';
    setErrors(nextErrors);
    setFailure(null);
    setMessage(null);
    if (Object.keys(nextErrors).length > 0) return;

    setBusy(true);
    try {
      const result = await apiPost<ChangePasswordResponse>('/api/auth/change-password', {
        oldPassword,
        newPassword,
      });
      setMessage(
        result.otherSessionsRevoked > 0
          ? `密码已更新，其他设备已退出（${result.otherSessionsRevoked} 台）`
          : '密码已更新',
      );
      reset();
      setOpen(false);
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'INVALID_INPUT') {
        setErrors({ oldPassword: caught.message });
      } else {
        setFailure(errorMessage(caught));
      }
    } finally {
      setBusy(false);
    }
  };

  const inputClass =
    'h-[48px] w-full rounded-control border border-line bg-white px-4 text-body text-ink focus:border-brand focus:outline-none';

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex h-[48px] w-full items-center justify-center rounded-control border border-line bg-white text-aux text-ink active:bg-surface-2"
      >
        {open ? '收起修改密码' : '修改密码'}
      </button>

      {message ? <p className="text-aux text-correct">{message}</p> : null}

      {open ? (
        <form onSubmit={(event) => void onSubmit(event)} className="flex flex-col gap-2" noValidate>
          <label className="flex flex-col gap-1">
            <span className="text-tiny text-ink-2">旧密码</span>
            <input
              type="password"
              value={oldPassword}
              onChange={(event) => setOldPassword(event.target.value)}
              autoComplete="current-password"
              className={inputClass}
              aria-invalid={Boolean(errors.oldPassword)}
            />
            {errors.oldPassword ? (
              <span className="text-tiny text-wrong">{errors.oldPassword}</span>
            ) : null}
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-tiny text-ink-2">新密码（至少 {PASSWORD_MIN_LENGTH} 位）</span>
            <input
              type="password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              autoComplete="new-password"
              className={inputClass}
              aria-invalid={Boolean(errors.newPassword)}
            />
            {errors.newPassword ? (
              <span className="text-tiny text-wrong">{errors.newPassword}</span>
            ) : null}
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-tiny text-ink-2">确认新密码</span>
            <input
              type="password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              autoComplete="new-password"
              className={inputClass}
              aria-invalid={Boolean(errors.confirm)}
            />
            {errors.confirm ? (
              <span className="text-tiny text-wrong">{errors.confirm}</span>
            ) : null}
          </label>

          {failure ? <p className="text-aux text-wrong">{failure}</p> : null}

          <button
            type="submit"
            disabled={busy}
            className="mt-2 flex h-[48px] w-full items-center justify-center rounded-control bg-brand text-body font-medium text-white active:bg-brand-press disabled:opacity-70"
          >
            {busy ? '提交中…' : '确认修改'}
          </button>
        </form>
      ) : null}
    </div>
  );
}

export default ChangePasswordForm;

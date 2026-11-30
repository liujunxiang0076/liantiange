/**
 * 单行错误 + 「重试」（PRD 通用错误态）。
 */
export interface ErrorLineProps {
  message: string;
  onRetry?: () => void;
  className?: string;
}

export function ErrorLine({ message, onRetry, className = '' }: ErrorLineProps): JSX.Element {
  return (
    <div className={`flex flex-wrap items-center justify-center gap-2 py-4 ${className}`}>
      <span className="text-aux text-wrong">{message}</span>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="flex min-h-[44px] items-center rounded-control px-2 text-aux text-brand active:bg-brand-soft"
        >
          重试
        </button>
      ) : null}
    </div>
  );
}

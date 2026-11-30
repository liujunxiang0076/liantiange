/**
 * React 版骨架块：尺寸必须与真实布局一致，避免注水后跳动（PRD 通用加载态）。
 */
export interface SkeletonProps {
  height?: string;
  width?: string;
  radius?: string;
  className?: string;
}

export function Skeleton({
  height = '16px',
  width = '100%',
  radius = '6px',
  className = '',
}: SkeletonProps): JSX.Element {
  return (
    <div
      className={`skeleton ${className}`}
      style={{ height, width, borderRadius: radius }}
      aria-hidden="true"
    />
  );
}

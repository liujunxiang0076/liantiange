/**
 * 按科目统计（PRD 5.7）：移动端每科 4 个数字的 2×2 网格，桌面两行表格。
 */
import type { SubjectStats } from '../shared/types.ts';
import { percent } from '../lib/format.ts';

export interface MeStatsProps {
  bySubject: SubjectStats[];
}

export function MeStats({ bySubject }: MeStatsProps): JSX.Element {
  return (
    <section className="flex flex-col gap-2" aria-label="统计">
      <h2 className="text-aux font-medium text-ink">统计</h2>
      <div className="overflow-hidden rounded-card border border-line bg-white">
        {bySubject.map((subject, index) => (
          <div
            key={subject.subjectId}
            className={`px-4 py-4 ${index > 0 ? 'border-t border-line' : ''}`}
          >
            <p className="text-aux text-ink">{subject.name}</p>
            <dl className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-4">
              <div className="flex flex-col gap-1">
                <dd className="text-num text-ink font-semibold leading-none tabular-nums">
                  {subject.questionCount}
                </dd>
                <dt className="text-tiny text-ink-2">总题数</dt>
              </div>
              <div className="flex flex-col gap-1">
                <dd className="text-num text-ink font-semibold leading-none tabular-nums">
                  {subject.attempted}
                </dd>
                <dt className="text-tiny text-ink-2">累计作答次数</dt>
              </div>
              <div className="flex flex-col gap-1">
                <dd className="text-num text-ink font-semibold leading-none tabular-nums">
                  {subject.attempted > 0 ? percent(subject.accuracy) : '—'}
                </dd>
                <dt className="text-tiny text-ink-2">正确率</dt>
              </div>
              <div className="flex flex-col gap-1">
                <dd className="text-num text-ink font-semibold leading-none tabular-nums">
                  {subject.wrongPending}
                </dd>
                <dt className="text-tiny text-ink-2">错题待复习</dt>
              </div>
            </dl>
          </div>
        ))}
      </div>
    </section>
  );
}

export default MeStats;

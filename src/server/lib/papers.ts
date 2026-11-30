/**
 * 组卷（ARCHITECTURE 4.3.6 / PRD 8.1）。
 *
 * 英语：按篇章整篇抽（完型 1 篇 10 空、阅读判断 2 篇 10 题、阅读选择 4 篇 20 题）
 * 自控：按题型随机抽（判断 20、单选 20、多选 10）
 */
import { EXAM_PRESETS, isPassageType } from '../../shared/constants.ts';
import type { ExamPaper, ExamSection, SubjectId } from '../../shared/types.ts';
import { AppError } from '../middleware/error.ts';
import { pickPassagesRandom, pickRandom } from '../db/questions.ts';

export interface BuiltPaper {
  paper: ExamPaper;
  sections: ExamSection[];
  questionIds: string[];
  passageIds: string[];
}

export function buildPaper(subjectId: SubjectId): BuiltPaper {
  const preset = EXAM_PRESETS[subjectId];
  if (!preset) {
    throw new AppError('INVALID_INPUT', `不支持的科目：${subjectId}`);
  }

  const sections: ExamSection[] = [];
  const questionIds: string[] = [];
  const passageIds: string[] = [];
  const points: Record<string, number> = {};

  for (const section of preset.sections) {
    let picked: string[] = [];
    if (isPassageType(section.type)) {
      const result = pickPassagesRandom(subjectId, [section.type], section.passageCount ?? 1);
      picked = result.questionIds;
      passageIds.push(...result.passageIds);
    } else {
      picked = pickRandom({
        subjectId,
        types: [section.type],
        limit: section.count,
        userId: null,
        excludeRecent: false,
      });
    }

    if (picked.length < section.count) {
      throw new AppError(
        'CONFLICT',
        `题量不足，无法组卷：${section.label} 需要 ${section.count} 题，实际只有 ${picked.length} 题`,
      );
    }
    if (picked.length > section.count) {
      // 篇章整篇抽可能多出（当前数据每篇题数与卷面一致，此处兜底截断）
      picked = picked.slice(0, section.count);
    }

    for (const questionId of picked) {
      questionIds.push(questionId);
      points[questionId] = section.points;
    }

    sections.push({
      type: section.type,
      label: section.label,
      count: picked.length,
      points: section.points,
      subtotal: picked.length * section.points,
    });
  }

  const total = sections.reduce((sum, section) => sum + section.subtotal, 0);
  if (total !== preset.totalScore) {
    throw new AppError('INTERNAL', `卷面总分异常：期望 ${preset.totalScore}，实际 ${total}`);
  }

  return { paper: { sections, points }, sections, questionIds, passageIds };
}

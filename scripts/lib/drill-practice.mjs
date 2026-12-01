import { login } from './site-session.mjs';

export async function drillPractice(request, db, email, password) {
  const { cookie, user } = await login(request, email, password);
  const get = route => request(route, { headers: { cookie } });
  async function data(route, body) {
    const response = body ? await request(route, {
      method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body),
    }) : await get(route);
    if (!response.ok) throw new Error(`${route} HTTP ${response.status}`);
    return (await response.json()).data;
  }
  const admin = await get('/api/banks');
  if (admin.status !== 404) throw new Error('演练需要普通账号');

  // 优先续上备份前已有的组。账号原本没有未结组时，只在演练工作副本建组并答一题。
  const unfinished = db.prepare(`SELECT id, cursor, answered, total, question_ids FROM practice_groups
    WHERE user_id = ? AND finished_at IS NULL AND answered < total ORDER BY updated_at DESC, rowid DESC LIMIT 1`);
  let group = unfinished.get(user.id);
  const createdForDrill = !group;
  if (createdForDrill) {
    const fresh = await data('/api/practice/groups', { subjectId: 'autocontrol', type: 'judge', mode: 'sequential', limit: 2 });
    await data('/api/attempts', { groupId: fresh.group.id, questionId: fresh.questions[0].id, answer: ['T'] });
    group = unfinished.get(user.id);
    if (group?.id !== fresh.group.id) throw new Error('演练组无法续练');
  }
  const finished = db.prepare(`SELECT id, total FROM practice_groups
    WHERE user_id = ? AND finished_at IS NOT NULL ORDER BY finished_at DESC, rowid DESC LIMIT 1`).get(user.id);
  const resultGroup = finished ?? group;
  const resume = await data('/api/practice/resume');
  const detail = await data(`/api/practice/groups/${group.id}`);
  const ids = JSON.parse(group.question_ids);
  if (resume.group?.id !== group.id || detail.group?.cursor !== group.cursor ||
      detail.group?.answered !== group.answered || JSON.stringify(detail.questions.map(q => q.id)) !== JSON.stringify(ids)) {
    throw new Error('续练题组、题序或进度与快照不符');
  }
  const result = await data(`/api/practice/groups/${resultGroup.id}/result`);
  if (result?.id !== resultGroup.id || result.total !== resultGroup.total) throw new Error('结果记录与还原库不符');
  for (const [route, island] of [[`/practice?group=${group.id}`, 'PracticeApp'], [`/result?group=${resultGroup.id}`, 'ResultView']]) {
    const page = await get(route);
    const html = await page.text();
    if (page.status !== 200 || !html.includes('data-shell="app"') || !html.includes(island)) {
      throw new Error(`演练页面未加载：${route}`);
    }
  }
  return { createdForDrill, resumed: group.id, cursor: group.cursor, answered: group.answered, result: resultGroup.id };
}

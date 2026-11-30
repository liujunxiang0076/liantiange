/** JSON 读写 + 路径小工具（解析/导入/校验脚本共用） */
import fs from 'node:fs/promises';
import path from 'node:path';

export function projectRoot() {
  return process.cwd();
}

export function dataPath(...segments) {
  return path.join(projectRoot(), 'data', ...segments);
}

export async function writeJsonFile(filePath, data) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  return filePath;
}

export async function readJsonFile(filePath) {
  const raw = await fs.readFile(filePath, 'utf8');
  return JSON.parse(raw);
}

export async function exists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

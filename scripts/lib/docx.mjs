/**
 * docx 抽取（jszip + fast-xml-parser 的 Node 版实现，对齐 tools/docx-dump.py 的语义）。
 *
 * 输出统一为「块」数组，保持文档顺序：
 *   { kind: 'p', text, red, redText }            —— 段落
 *   { kind: 't', cells: string[], text, red }     —— 表格行（cell 以 ' | ' 连接）
 *
 * 只保留有文字的块（空段落丢弃）。
 */
import fs from 'node:fs/promises';
import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';

const RED_VALUES = new Set(['FF0000', 'C00000', 'E00000']);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  preserveOrder: true,
  trimValues: false,
  parseTagValue: false,
  parseAttributeValue: false,
});

/** 'w:p' → 'p'；'#text' 原样返回 */
function localName(key) {
  if (key === '#text') return '#text';
  const idx = key.indexOf(':');
  return idx >= 0 ? key.slice(idx + 1) : key;
}

/** 取节点自身的标签名与子数组（preserveOrder 结构） */
function tagOf(node) {
  if (typeof node !== 'object' || node === null) return null;
  for (const key of Object.keys(node)) {
    if (key === ':@') continue;
    return { name: localName(key), children: node[key] };
  }
  return null;
}

function attributesOf(node) {
  const attrs = node[':@'];
  return attrs && typeof attrs === 'object' ? attrs : {};
}

function propertyOfRun(runNode, property) {
  const runTag = tagOf(runNode);
  if (!runTag || !Array.isArray(runTag.children)) return null;
  for (const child of runTag.children) {
    const tag = tagOf(child);
    if (!tag || tag.name !== 'rPr' || !Array.isArray(tag.children)) continue;
    for (const prop of tag.children) {
      const propTag = tagOf(prop);
      if (!propTag || propTag.name !== property) continue;
      const attrs = attributesOf(prop);
      const val = attrs['@_w:val'] ?? attrs['@_val'];
      return typeof val === 'string' ? val.toUpperCase() : null;
    }
  }
  return null;
}

/** 递归把节点下的文字拼出来：w:t 文本、w:tab → \t、w:br/w:cr → \n */
function textOf(nodes) {
  if (!Array.isArray(nodes)) return '';
  let out = '';
  for (const node of nodes) {
    const tag = tagOf(node);
    if (!tag) continue;
    if (tag.name === '#text') {
      out += String(tag.children ?? '');
      continue;
    }
    if (tag.name === 'tab') {
      out += '\t';
      continue;
    }
    if (tag.name === 'br' || tag.name === 'cr') {
      out += '\n';
      continue;
    }
    if (tag.name === 'pPr' || tag.name === 'rPr' || tag.name === 'sectPr' || tag.name === 'tblPr') {
      continue;
    }
    if (Array.isArray(tag.children)) {
      out += textOf(tag.children);
    }
  }
  return out;
}

/** 段落 → { text, red, redText }（red 表示段内含红色 run） */
function paragraphInfo(children) {
  let text = '';
  let redText = '';
  const runs = [];
  if (!Array.isArray(children)) return { text, redText, runs };
  for (const node of children) {
    const tag = tagOf(node);
    if (!tag) continue;
    if (tag.name === 'r') {
      const runText = textOf(tag.children);
      if (!runText) continue;
      const color = propertyOfRun(node, 'color');
      runs.push({ text: runText, color, highlight: propertyOfRun(node, 'highlight'), underline: propertyOfRun(node, 'u') });
      if (color && RED_VALUES.has(color)) redText += runText;
      text += runText;
      continue;
    }
    if (tag.name === 'pPr') continue;
    if (Array.isArray(tag.children)) {
      const nested = paragraphInfo(tag.children);
      text += nested.text;
      redText += nested.redText;
      runs.push(...nested.runs);
    }
  }
  return { text, redText, runs };
}

function collectTableRows(tableChildren, out) {
  if (!Array.isArray(tableChildren)) return;
  for (const rowNode of tableChildren) {
    const row = tagOf(rowNode);
    if (!row || row.name !== 'tr' || !Array.isArray(row.children)) continue;
    const cells = [];
    for (const cellNode of row.children) {
      const cell = tagOf(cellNode);
      if (!cell || cell.name !== 'tc' || !Array.isArray(cell.children)) continue;
      const parts = [];
      for (const childNode of cell.children) {
        const child = tagOf(childNode);
        if (!child) continue;
        if (child.name === 'p') {
          const info = paragraphInfo(child.children);
          const trimmed = info.text.trim();
          if (trimmed) parts.push(trimmed);
        }
      }
      cells.push(parts.join(' '));
    }
    if (cells.some((c) => c.length > 0)) {
      out.push({ kind: 't', cells, text: cells.join(' | '), red: false, redText: '' });
    }
  }
}

function walkBody(nodes, out) {
  if (!Array.isArray(nodes)) return;
  for (const node of nodes) {
    const tag = tagOf(node);
    if (!tag) continue;
    if (tag.name === 'p') {
      const info = paragraphInfo(tag.children);
      const trimmed = info.text.trim();
      if (trimmed) {
        out.push({
          kind: 'p',
          text: trimmed,
          runs: info.runs,
          red: info.redText.length > 0,
          redText: info.redText,
        });
      }
      continue;
    }
    if (tag.name === 'tbl') {
      collectTableRows(tag.children, out);
      continue;
    }
    if (Array.isArray(tag.children)) {
      walkBody(tag.children, out);
    }
  }
}

function findFirst(nodes, name) {
  if (!Array.isArray(nodes)) return null;
  for (const node of nodes) {
    const tag = tagOf(node);
    if (!tag) continue;
    if (tag.name === name) return tag;
    if (Array.isArray(tag.children)) {
      const found = findFirst(tag.children, name);
      if (found) return found;
    }
  }
  return null;
}

/**
 * 读取 docx → 块数组。
 * @param {string} filePath
 * @returns {Promise<Array<{kind:'p'|'t', text:string, cells?:string[], red:boolean, redText:string}>>}
 */
export async function readDocxBlocks(filePath) {
  const buffer = await fs.readFile(filePath);
  const zip = await JSZip.loadAsync(buffer);
  const entry = zip.file('word/document.xml');
  if (!entry) {
    throw new Error(`[docx] ${filePath} 内没有 word/document.xml`);
  }
  const xml = await entry.async('string');
  const parsed = parser.parse(xml);
  const body = findFirst(parsed, 'body');
  if (!body) {
    throw new Error(`[docx] ${filePath} 解析不到 w:body`);
  }
  const blocks = [];
  walkBody(body.children, blocks);
  return blocks;
}

/** 只要段落文本 */
export async function readDocxParagraphs(filePath) {
  const blocks = await readDocxBlocks(filePath);
  return blocks.filter((b) => b.kind === 'p').map((b) => b.text);
}

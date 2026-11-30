"""把 docx 抽成带颜色信息的纯文本，便于人工核对题库结构。

用法: python tools/docx-dump.py <docx> <out.txt>
输出格式:
  [P] 段落文本            <- 普通段落
  [T] 单元格文本          <- 表格单元格
  [P:red] 段落文本        <- 段落内含红色 run（英语题库用红色标记正确答案）
"""
import sys
import zipfile
import xml.etree.ElementTree as ET

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def run_text(r):
    parts = []
    for node in r.iter():
        tag = node.tag
        if tag == W + "t":
            parts.append(node.text or "")
        elif tag == W + "tab":
            parts.append("\t")
        elif tag == W + "br":
            parts.append("\n")
    return "".join(parts)


def run_color(r):
    rpr = r.find(W + "rPr")
    if rpr is None:
        return None
    color = rpr.find(W + "color")
    if color is None:
        return None
    return color.get(W + "val")


def para_info(p):
    text = []
    has_red = False
    for r in p.iter(W + "r"):
        t = run_text(r)
        if not t:
            continue
        c = (run_color(r) or "").upper()
        if c in ("FF0000", "C00000", "E00000"):
            has_red = True
        text.append(t)
    return "".join(text), has_red


def main():
    src, out = sys.argv[1], sys.argv[2]
    z = zipfile.ZipFile(src)
    root = ET.fromstring(z.read("word/document.xml"))
    body = root.find(W + "body")
    lines = []

    def walk(node):
        for child in node:
            if child.tag == W + "p":
                text, red = para_info(child)
                text = text.strip()
                if text:
                    lines.append(("[P:red] " if red else "[P] ") + text)
            elif child.tag == W + "tbl":
                for tr in child.findall(W + "tr"):
                    cells = []
                    for tc in tr.findall(W + "tc"):
                        buf = []
                        for p in tc.findall(W + "p"):
                            t, _ = para_info(p)
                            if t.strip():
                                buf.append(t.strip())
                        cells.append(" ".join(buf))
                    if any(cells):
                        lines.append("[T] " + " | ".join(cells))
            else:
                walk(child)

    walk(body)
    with open(out, "w", encoding="utf8") as f:
        f.write("\n".join(lines))
    print(f"{src} -> {out}, lines={len(lines)}")


if __name__ == "__main__":
    main()

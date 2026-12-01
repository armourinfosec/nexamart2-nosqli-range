"""Extract and highlight the vulnerable / secure regions of NexaMart2's source.

A region is the text between `// #region <name> <kind>` and its `// #endregion`. The source is only read, never run.
Everything is HTML-escaped; highlighting only wraps escaped text in <span class="tok-…">.
"""
from __future__ import annotations

import re
from html import escape
from pathlib import Path

from .catalog import CODE_PREFIX

_REGION_START = re.compile(r"^\s*//\s*#region\b")
_REGION_END = re.compile(r"^\s*//\s*#endregion\b")

# Lines where the query reaches a database (marked so the learner finds the sink at a glance).
SINK_PATTERN = re.compile(
    r"\.(?:find|findOne|findOneAndUpdate|findOneAndDelete|updateOne|updateMany|deleteOne|deleteMany|aggregate|"
    r"countDocuments|distinct|insertOne|replaceOne|bulkWrite|sendCommand|post)\s*\(|\$where\b|\$function\b|"
    r"\$accumulator\b")

_TOKENS = re.compile(r"""
    (?P<c>//[^\n]*|/\*.*?(?:\*/|\Z))
  | (?P<s>'(?:\\.|[^'\\\n])*'?|"(?:\\.|[^"\\\n])*"?|`(?:\\.|[^`\\])*`?)
  | (?P<o>\$[A-Za-z_][A-Za-z0-9_]*)
  | (?P<n>\b\d+(?:\.\d+)?\b)
  | (?P<k>\b(?:async|await|break|case|catch|class|const|continue|default|delete|do|else|export|extends|false|
        finally|for|function|if|in|instanceof|let|new|null|of|return|switch|this|throw|true|try|typeof|undefined|
        var|void|while|yield)\b)
""", re.S | re.X)


def extract_region(text: str, region: str, kind: str) -> tuple[list[str], int] | None:
    """Return (lines, first_line_number) of the region, or None when it is not in the text.

    The marker lines themselves are not included. Nested regions are kept whole.
    """
    start = re.compile(r"^\s*//\s*#region\s+" + re.escape(region) + r"\s+" + re.escape(kind) + r"\s*$")
    lines = text.splitlines()
    for index, line in enumerate(lines):
        if not start.match(line):
            continue
        depth = 0
        for end in range(index + 1, len(lines)):
            if _REGION_START.match(lines[end]):
                depth += 1
            elif _REGION_END.match(lines[end]):
                if depth == 0:
                    return lines[index + 1:end], index + 2
                depth -= 1
        return None  # no closing marker
    return None


def highlight(code: str) -> list[str]:
    """One escaped HTML string per line, with comments, strings, $operators, numbers and keywords marked."""
    out: list[str] = []
    pos = 0
    for match in _TOKENS.finditer(code):
        out.append(escape(code[pos:match.start()], quote=False))
        cls = match.lastgroup
        # Close the span at each newline so the result can be split into balanced lines.
        out.append("\n".join(f'<span class="tok-{cls}">{escape(piece, quote=False)}</span>' if piece else ""
                             for piece in match.group(0).split("\n")))
        pos = match.end()
    out.append(escape(code[pos:], quote=False))
    return "".join(out).split("\n")


def source_path(code_dir: Path, manifest_path: str) -> Path | None:
    """services/shop/src/x.js -> <code_dir>/src/x.js, refusing anything outside <code_dir>/src."""
    if not manifest_path.startswith(CODE_PREFIX):
        return None
    root = (Path(code_dir) / "src").resolve()
    candidate = (root / manifest_path[len(CODE_PREFIX):]).resolve()
    if candidate != root and root not in candidate.parents:
        return None
    return candidate


def render_region(code_dir: Path, manifest_path: str, region: str, kind: str) -> dict:
    """A render-ready dict: {available, path, start, end, lines:[{number, html, sink}]} or {available: False, reason}."""
    base = {"available": False, "path": manifest_path, "region": region, "kind": kind}
    path = source_path(code_dir, manifest_path)
    if path is None:
        return {**base, "reason": "The source path is outside the shop's src folder."}
    try:
        text = path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return {**base, "reason": f"{manifest_path} is not included in this build."}
    found = extract_region(text, region, kind)
    if not found:
        return {**base, "reason": f"Region {region} {kind} was not found in {manifest_path}."}
    raw_lines, first = found
    html_lines = highlight("\n".join(raw_lines))
    lines = [{"number": first + offset, "html": html, "sink": bool(SINK_PATTERN.search(raw))
              and not raw.lstrip().startswith("//")}
             for offset, (raw, html) in enumerate(zip(raw_lines, html_lines))]
    end = first + len(raw_lines) - 1 if raw_lines else first
    return {**base, "available": True, "start": first, "end": end, "lines": lines}

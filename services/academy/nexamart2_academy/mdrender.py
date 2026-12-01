"""Markdown rendering for the Docs pages, with raw HTML switched off.

Raw HTML blocks and inline tags are not passed through (they are rendered as escaped text), link and image URLs
are limited to http(s), mailto, relative paths and fragments, and the tables extension's inline `style` alignment
(blocked by the CSP) becomes a class.
"""
from __future__ import annotations

import re
from urllib.parse import urlsplit

import markdown
from markdown.extensions import Extension
from markdown.treeprocessors import Treeprocessor

_ALIGN = re.compile(r"text-align:\s*(left|center|right)")
_SAFE_SCHEMES = ("", "http", "https", "mailto")


def _safe_url(url: str) -> bool:
    cleaned = re.sub(r"[\x00-\x20]+", "", url or "")
    try:
        return urlsplit(cleaned).scheme.lower() in _SAFE_SCHEMES
    except ValueError:
        return False


class _SafeTree(Treeprocessor):
    def run(self, root):
        for el in root.iter():
            for attr in ("href", "src"):
                value = el.get(attr)
                if value is not None and not _safe_url(value):
                    el.set(attr, "#")
            style = el.attrib.pop("style", None)
            if style:
                match = _ALIGN.search(style)
                if match:
                    el.set("class", f"align-{match.group(1)}")
            for attr in list(el.attrib):
                if attr.lower().startswith("on"):
                    del el.attrib[attr]
        return None


class _NoRawHtml(Extension):
    def extendMarkdown(self, md):
        md.preprocessors.deregister("html_block")
        md.inlinePatterns.deregister("html")
        md.treeprocessors.register(_SafeTree(md), "nexamart2_safe", 0)


def render(text: str) -> str:
    md = markdown.Markdown(extensions=["fenced_code", "tables", "sane_lists", _NoRawHtml()], output_format="html")
    return md.convert(text or "")


def link_docs(text: str) -> str:
    """Links between docs ("security-model.md", "./x.md#part") point at /docs/<name>."""
    return re.sub(r"\]\((?:\./)?([A-Za-z0-9][A-Za-z0-9_-]*)\.md(#[^)\s]*)?\)",
                  lambda m: f"](/docs/{m.group(1)}{m.group(2) or ''})", text)


def title_of(text: str, fallback: str) -> str:
    for line in text.splitlines():
        match = re.match(r"^#\s+(.+?)\s*#*\s*$", line)
        if match:
            return match.group(1).strip()
    return fallback

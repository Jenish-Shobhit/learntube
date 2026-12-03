export const COMMENT_MESSAGE = "Comments are not allowed in this repository. Use clear names, or put the explanation in the docs.";

const RAW_TEXT = new Set(["script", "style", "textarea", "title", "xmp", "iframe", "noembed", "noframes", "noscript", "plaintext"]);
const IDENT_CHAR = /[-\w\u0080-\uffff]/;
const HTML_SPACE = /[\t\n\f\r ]/;

export function cssComments(css) {
  const found = [];
  let i = 0;
  while (i < css.length) {
    const c = css[i];
    if (c === "/" && css[i + 1] === "*") {
      const close = css.indexOf("*/", i + 2);
      const end = close < 0 ? css.length : close + 2;
      found.push({ start: i, end });
      i = end;
    } else if (c === '"' || c === "'") {
      i++;
      while (i < css.length && css[i] !== c && css[i] !== "\n") i += css[i] === "\\" ? 2 : 1;
      i++;
    } else if (c === "\\") {
      i += 2;
    } else if (/^url\([\t\n\f\r ]*[^\t\n\f\r "')]/i.test(css.slice(i, i + 64)) && !IDENT_CHAR.test(css[i - 1] || "")) {
      i += 4;
      while (i < css.length && css[i] !== ")") i += css[i] === "\\" ? 2 : 1;
      i++;
    } else {
      i++;
    }
  }
  return found;
}

function tagEnd(html, from) {
  let i = from;
  let afterEquals = false;
  while (i < html.length && html[i] !== ">") {
    const c = html[i];
    if (afterEquals && (c === '"' || c === "'")) {
      const close = html.indexOf(c, i + 1);
      i = close < 0 ? html.length : close + 1;
      afterEquals = false;
      continue;
    }
    if (c === "=") afterEquals = true;
    else if (!HTML_SPACE.test(c)) afterEquals = false;
    i++;
  }
  return Math.min(i + 1, html.length);
}

export function htmlComments(html) {
  const comments = [];
  const styleComments = [];
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt < 0) break;
    const next = html[lt + 1] || "";
    if (html.startsWith("<!--", lt)) {
      const close = /--!?>/g;
      close.lastIndex = lt + 2;
      const m = close.exec(html);
      const end = m ? m.index + m[0].length : html.length;
      comments.push({ start: lt, end });
      i = end;
    } else if (/^<!doctype/i.test(html.slice(lt, lt + 9))) {
      i = tagEnd(html, lt);
    } else if (next === "!" || next === "?" || (next === "/" && !/[a-z>]/i.test(html[lt + 2] || ""))) {
      const close = html.indexOf(">", lt);
      const end = close < 0 ? html.length : close + 1;
      comments.push({ start: lt, end });
      i = end;
    } else if (next === "/") {
      i = tagEnd(html, lt);
    } else if (/[a-z]/i.test(next)) {
      const name = /^[a-z][^\t\n\f\r />]*/i.exec(html.slice(lt + 1))[0].toLowerCase();
      i = tagEnd(html, lt);
      if (RAW_TEXT.has(name)) {
        const closeTag = new RegExp(`</${name}(?=[\\t\\n\\f\\r />])`, "ig");
        closeTag.lastIndex = i;
        const m = closeTag.exec(html);
        const contentEnd = m ? m.index : html.length;
        if (name === "style") {
          for (const c of cssComments(html.slice(i, contentEnd))) styleComments.push({ start: i + c.start, end: i + c.end });
        }
        i = contentEnd;
      }
    } else {
      i = lt + 1;
    }
  }
  return { comments, styleComments };
}

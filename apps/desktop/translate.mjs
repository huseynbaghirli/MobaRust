// The sources are written in English. The build puts the known texts through `t`,
// so nothing the user typed or a server sent is ever translated.
import { readFileSync, readdirSync } from "node:fs";
import ts from "typescript";

const TEXT_ATTRIBUTES = new Set(["aria-label", "title", "placeholder", "alt", "label", "hint", "description", "detail", "eyebrow", "heading"]);
const TEXT_PROPERTIES = new Set(["label", "short", "title", "detail", "description", "hint", "message", "reason", "name"]);
const NOT_TRANSLATED = new Set(["i18n.ts", "languages.ts", "main.tsx"]);

/** JSX joins lines and drops the spaces around them. */
function jsxText(raw) {
  const lines = raw.split(/\r?\n/);
  return lines.map((line, index) => (index > 0 ? line.trimStart() : line)).map((line, index) => (index < lines.length - 1 ? line.trimEnd() : line)).filter(Boolean).join(" ")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&nbsp;/g, "\u00a0");
}

const hasJsx = (node) => ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node) || Boolean(ts.forEachChild(node, (child) => hasJsx(child) || undefined));
const isText = (node) => ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);
const EQUALITY = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken]);

const parse = (name, source) => ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, name.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

/** Texts that the program compares must stay as they are. */
function comparedTexts(tree) {
  const found = new Set();
  const visit = (node) => {
    if (ts.isBinaryExpression(node) && EQUALITY.has(node.operatorToken.kind)) for (const side of [node.left, node.right]) if (isText(side)) found.add(side.text);
    if (ts.isCaseClause(node) && isText(node.expression)) found.add(node.expression.text);
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

/** Whether a text without a space, such as “Open”, is only shown. */
function isShown(node) {
  let child = node;
  let parent = node.parent;
  while (ts.isConditionalExpression(parent) && parent.condition !== child || ts.isParenthesizedExpression(parent) || ts.isBinaryExpression(parent) && parent.right === child && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(parent.operatorToken.kind)) {
    child = parent;
    parent = parent.parent;
  }
  if (ts.isPropertyAssignment(parent)) return parent.initializer === child && TEXT_PROPERTIES.has(parent.name.getText());
  if (!ts.isJsxExpression(parent)) return false;
  return !ts.isJsxAttribute(parent.parent) || TEXT_ATTRIBUTES.has(parent.parent.name.getText());
}

/** Calls `use(text)` for every text; it answers whether there is a translation. */
export function translate(name, source, use) {
  if (NOT_TRANSLATED.has(name)) return source;
  const tree = parse(name, source);
  const compared = comparedTexts(tree);
  let changed = false;
  const call = (text, values = []) => {
    changed = true;
    return `__t(${[JSON.stringify(text), ...values].join(", ")})`;
  };
  const known = (text) => /[A-Za-z]{2}/.test(text) && use(text);

  /** The source of a node with its own texts changed. */
  const render = (node) => {
    const own = replacement(node);
    if (own !== null) return own;
    let result = "";
    let at = node.getStart(tree);
    const edit = (start, end, text) => { result += source.slice(at, start) + text; at = end; };
    const children = ts.isJsxElement(node) || ts.isJsxFragment(node) ? jsxChildren(node.children) : [];
    for (const { start, end, text } of children) edit(start, end, text);
    if (children.length === 0) ts.forEachChild(node, (child) => { edit(child.getStart(tree), child.end, render(child)); });
    else {
      const [first, last] = ts.isJsxElement(node) ? [node.openingElement, node.closingElement] : [node.openingFragment, node.closingFragment];
      result = render(first) + result.slice(first.end - node.getStart(tree)) + source.slice(at, last.end);
      at = last.end;
    }
    return result + source.slice(at, node.end);
  };

  const jsxChildren = (children) => {
    const edits = [];
    const joins = (child) => ts.isJsxText(child) || ts.isJsxExpression(child) && child.expression && !child.dotDotDotToken && !hasJsx(child.expression);
    const plain = (child) => edits.push({ start: child.pos, end: child.end, text: ts.isJsxText(child) ? textPiece(child) : render(child) });
    for (let index = 0; index < children.length;) {
      let end = index;
      while (end < children.length && joins(children[end])) end += 1;
      const run = children.slice(index, end);
      const sentence = run.length > 1 && run.some(ts.isJsxText) && wholeSentence(run);
      if (sentence) edits.push({ start: run[0].pos, end: run.at(-1).end, text: sentence });
      else if (run.length > 0) run.forEach(plain);
      else { plain(children[index]); end = index + 1; }
      index = end;
    }
    return edits;
  };

  const spaced = (text, inner) => {
    const [lead] = text.match(/^\s*/);
    const [trail] = text.match(/\s*$/);
    return `${lead && `{${JSON.stringify(lead)}}`}{${inner}}${trail && `{${JSON.stringify(trail)}}`}`;
  };
  const textPiece = (child) => {
    const text = jsxText(child.text);
    return text.trim() && known(text.trim()) ? spaced(text, call(text.trim())) : source.slice(child.pos, child.end);
  };
  const wholeSentence = (run) => {
    const values = [];
    const text = run.map((child) => {
      if (ts.isJsxText(child)) return jsxText(child.text);
      if (isText(child.expression)) return child.expression.text;
      values.push(child.expression);
      return `{${values.length - 1}}`;
    }).join("");
    if (!known(text.trim())) return null;
    return spaced(text, `...${call(text.trim(), values.map(render)).replace("__t(", "__tx(")}`);
  };

  const replacement = (node) => {
    if (ts.isImportDeclaration(node) || ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return source.slice(node.getStart(tree), node.end);
    if (ts.isJsxAttribute(node)) {
      const attribute = node.name.getText();
      if (node.initializer && ts.isStringLiteral(node.initializer)) return TEXT_ATTRIBUTES.has(attribute) && known(node.initializer.text) ? `${attribute}={${call(node.initializer.text)}}` : source.slice(node.getStart(tree), node.end);
      return null;
    }
    const isKey = node.parent && (ts.isPropertyAssignment(node.parent) && node.parent.name === node || ts.isElementAccessExpression(node.parent) || ts.isExportDeclaration(node.parent) || ts.isExpressionStatement(node.parent));
    if (isText(node) && !isKey && !(node.parent && ts.isTaggedTemplateExpression(node.parent))) {
      const shown = isShown(node);
      const wanted = shown || !compared.has(node.text) && /^[^a-z].* /s.test(node.text);
      return wanted && !(node.parent && ts.isBinaryExpression(node.parent) && EQUALITY.has(node.parent.operatorToken.kind)) && !(node.parent && ts.isCaseClause(node.parent)) && known(node.text) ? call(node.text) : source.slice(node.getStart(tree), node.end);
    }
    if (ts.isTemplateExpression(node) && !ts.isTaggedTemplateExpression(node.parent)) {
      const text = node.head.text + node.templateSpans.map(({ literal }, index) => `{${index}}${literal.text}`).join("");
      if (/[A-Za-z]{3}/.test(text) && / /.test(text) && known(text)) return call(text, node.templateSpans.map(({ expression }) => render(expression)));
    }
    return null;
  };

  const body = tree.statements.map((statement) => source.slice(statement.pos, statement.getStart(tree)) + render(statement)).join("") + source.slice(tree.statements.at(-1)?.end ?? 0);
  return changed ? `import { t as __t, tx as __tx } from "./i18n.ts";${body}` : source;
}

export const localeFolder = new globalThis.URL("./src/locales/", import.meta.url);

export function knownTexts() {
  return new Set(readdirSync(localeFolder).flatMap((file) => Object.keys(JSON.parse(readFileSync(new globalThis.URL(file, localeFolder), "utf8")))));
}

/** The Vite plugin. */
export function translations() {
  let known = new Set();
  return {
    name: "mobarust-translations",
    enforce: "pre",
    buildStart() { known = knownTexts(); },
    transform(source, id) {
      const [, name] = id.replaceAll("\\", "/").match(/\/src\/([\w.-]+\.tsx?)$/) ?? [];
      return name ? { code: translate(name, source, (text) => known.has(text)), map: null } : null;
    },
  };
}

/**
 * Finds interface text in the source and routes it through the translation runtime.
 *
 * Developers keep writing plain English. The English text is the catalog key, so the Vite plugin (which
 * rewrites the renderer) and the catalog script (which lists what needs translating) share this one
 * analysis and cannot disagree. docs/LOCALIZATION.md describes the rules for contributors.
 */
import MagicString from 'magic-string';
import { parseAst } from 'vite';

const TEXT_WORDS = 'label|title|description|message|text|hint|tooltip|caption|heading|subtitle|summary|placeholder|notice|warning|detail|details|help|helper|note|body|content|alt|suffix|headline|copy|instruction|instructions|question|explanation|footer|badge|subtext|info|category|group|parts|steps|notes|meta';
const TEXT_NAME = new RegExp(`^(?:aria-?)?(?:${TEXT_WORDS})$|(?:${TEXT_WORDS.replace(/\b[a-z]/g, (c) => c.toUpperCase())})$`);
const TEXT_MAP_NAME = /(?:^|_)(?:LABELS?|TITLES?|DESCRIPTIONS?|MESSAGES?|HINTS?|COPY|TEXTS?)$|(?:Labels|Titles|Descriptions|Messages|Hints)$/;
/** Left in English where they are produced (logs, API, error matching) and translated when displayed. */
const DISPLAYED_LATER_NAME = /^(?:buttons|buttonLabel|error|errors|reason|fallback|fallbackMessage|warnings|issue|issues|blockers|subject)$|Error$/;
/** Values that carry a message from elsewhere, so they are looked up when they are shown. */
const MESSAGE_VALUE = /^(?:error|reason|message|warning|issue)$|(?:Error|Reason|ErrorMessage)$/;
const TEXT_SETTER = /^set[A-Z]\w*$/;
const INLINE_ELEMENTS = new Set(['a', 'b', 'button', 'code', 'em', 'i', 'kbd', 'span', 'strong']);
/** Names, formats, and commands that are the same in every language. */
const VERBATIM_TEXT = /^(?:LyricDisplay|NDI|OSC|MIDI|OBS|OBS Studio|vMix|Wirecast|LDSONG|TXT|LRC|PDF|HEX|RGB|HSL|BGRA|HH|MM|MM:SS|H:MM:SS|TCP\/IP|FFmpeg|Google|Markdown|Aa|ufw:|firewalld:|(?:sudo|npm) .*|[A-Z]:\\.*|\d+x\d+.*|EADDRINUSE|UNKNOWN)$/;
/** A new section's name is saved with the song and recognized by its English word. */
const SECTION_NAME = /^(?:Verse|Pre-Chorus|Chorus|Bridge|Tag|Refrain) (?:\d+|\{\d+\})$/;
/** Messages for developers and logs: "[Logging] …", "requestId is required", "useToast must be used within…". */
const DEVELOPER_TEXT = /^\[|^(?!macOS )[a-z]+[A-Z]\w* |^[A-Z][A-Z_]+_[A-Z]+:/;
const VERBATIM_ELEMENTS = new Set(['code', 'pre', 'kbd', 'style', 'script', 'samp']);
const PASS_THROUGH_METHODS = new Set(['join', 'filter', 'trim', 'concat', 'map']);
const MEMO_CALLS = new Set(['useMemo', 'useCallback']);
const UNITS = new Set(['px', 'ms', 'fps', 'mb', 'kb', 'gb', 'db', 'hz', 'khz', 'pt', 'em', 'rem', 'vh', 'vw', 'deg', 'kbps', 'mbps', 'cc', 'ch']);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', middot: '·', bull: '•', hellip: '…', mdash: '—', ndash: '–', rarr: '→', larr: '←', times: '×', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’' };
const MAX_CONDITIONS = 2;
/** Section names are lyric content: they are matched, saved and shown on outputs as written. */
const CONTENT_SOURCES = /\/shared\/lyricsParsing\//;
const IGNORE_MARKER = 'i18n-ignore';

const isTextName = (name) => typeof name === 'string' && TEXT_NAME.test(name);
const isString = (node) => node?.type === 'Literal' && typeof node.value === 'string';
const isFunction = (node) => node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionExpression' || node?.type === 'FunctionDeclaration';

const decodeEntities = (value) => value.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (match, entity) => {
  if (entity[0] === '#') {
    const isHex = entity[1].toLowerCase() === 'x';
    return String.fromCodePoint(Number.parseInt(entity.slice(isHex ? 2 : 1), isHex ? 16 : 10));
  }
  return ENTITIES[entity] ?? match;
});

/** The whitespace rules React applies to text between tags. */
const cleanJsxText = (raw) => {
  const lines = raw.split(/\r\n|\n|\r/);
  const kept = [];
  lines.forEach((line, index) => {
    let text = line.replace(/\t/g, ' ');
    if (index > 0) text = text.replace(/^ +/, '');
    if (index < lines.length - 1) text = text.replace(/ +$/, '');
    if (text) kept.push(text);
  });
  return decodeEntities(kept.join(' '));
};

function isTranslatable(message, { fromMarkup = false } = {}) {
  const text = message.replace(/<\/?\d+>|\{\d+\}/g, ' ').trim();
  const words = text.match(/\p{L}{2,}/gu);
  if (!words || words.every((word) => UNITS.has(word.toLowerCase()))) return false;
  if (/^(?:https?:|mailto:|data:|[-/#.@])\S*$/.test(message)) return false;
  if (/^(?:(?:Ctrl|Cmd|Alt|Shift|Option)\+)+\S+$/.test(text)) return false;
  if (/^[A-Z\d]+(?:_[A-Z\d]+)+$/.test(text)) return false;
  if (/^(?:rgba?|hsla?|var|calc|url|linear-gradient)\(/.test(text)) return false;
  if (VERBATIM_TEXT.test(text) || SECTION_NAME.test(message) || (!fromMarkup && DEVELOPER_TEXT.test(message))) return false;
  // Class lists such as 'text-red-600 dark:text-red-400' sit in maps named after the text they colour.
  if (!fromMarkup && text.split(/\s+/).every((word) => /^[a-z\d!][^\sA-Z]*[-:[][^\s]*$/.test(word))) return false;
  // Identifiers such as 'outline' or 'fade-in' share property names with real text.
  if (!fromMarkup && /^[a-z\d][\w./:{}-]*$/.test(message)) return false;
  return true;
}

class Analyzer {
  constructor(code) {
    this.code = code;
    this.messages = [];
    this.conflicts = [];
    this.returnsText = [];
    this.helpers = new Set();
  }

  slice(node) { return this.code.slice(node.start, node.end); }

  /** Source text of a node with every nested translation applied. */
  render(node, edits = this.visit(node)) {
    let output = '';
    let cursor = node.start;
    for (const edit of [...edits].sort((a, b) => a.start - b.start)) {
      output += this.code.slice(cursor, edit.start) + edit.text;
      cursor = edit.end;
    }
    return output + this.code.slice(cursor, node.end);
  }

  isIgnored(node) {
    const lineStart = this.code.lastIndexOf('\n', node.start - 1) + 1;
    const previousLineStart = this.code.lastIndexOf('\n', lineStart - 2) + 1;
    const lineEnd = this.code.indexOf('\n', node.start);
    const line = this.code.slice(lineStart, lineEnd < 0 ? undefined : lineEnd);
    const previousLine = this.code.slice(previousLineStart, Math.max(previousLineStart, lineStart - 1)).trim();
    return line.includes(IGNORE_MARKER) || (/^(?:\/\/|\/\*|\{\/\*)/.test(previousLine) && previousLine.includes(IGNORE_MARKER));
  }

  record(message, node) {
    this.messages.push({ message, start: node.start });
  }

  children(node) {
    const found = [];
    for (const [key, value] of Object.entries(node)) {
      if (key === 'parent') continue;
      if (Array.isArray(value)) found.push(...value.filter((item) => item && typeof item.type === 'string'));
      else if (value && typeof value.type === 'string') found.push(value);
    }
    return found;
  }

  visitChildren(node) { return this.children(node).flatMap((child) => this.visit(child)); }

  withReturns(isText, callback) {
    this.returnsText.push(isText);
    try { return callback(); } finally { this.returnsText.pop(); }
  }

  /** General code: look for the places whose name or position says they hold interface text. */
  visit(node) {
    if (!node) return [];
    switch (node.type) {
      case 'JSXElement':
      case 'JSXFragment':
        return this.visitMarkup(node);
      case 'JSXAttribute':
        return this.visitAttribute(node);
      case 'Property':
        if (node.value?.type === 'AssignmentPattern' || node.shorthand) return this.visit(node.value);
        return [...(node.computed ? this.visit(node.key) : []), ...this.visitNamed(node.key.name ?? node.key.value, node.value, node)];
      case 'PropertyDefinition':
        return this.visitNamed(node.key?.name, node.value, node);
      case 'AssignmentPattern':
        return this.visitNamed(node.left.name, node.right, node);
      case 'VariableDeclarator':
        return [...this.visit(node.id), ...this.visitNamed(node.id.name, node.init, node)];
      case 'AssignmentExpression':
        return [...this.visit(node.left), ...this.visitNamed(node.left.name ?? node.left.property?.name, node.right, node)];
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        if (DISPLAYED_LATER_NAME.test(node.id?.name || '')) return this.visitFunction(node, 'recorded');
        return this.visitFunction(node, isTextName(node.id?.name));
      case 'ReturnStatement':
        if (this.returnsText.at(-1) === 'recorded') this.recordOnly(node.argument);
        else if (this.returnsText.at(-1)) return this.visitText(node.argument);
        return this.visit(node.argument);
      case 'NewExpression':
        if (/Error$/.test(node.callee.name || '')) {
          this.recordOnly(node.arguments[0]);
          return this.visitChildren(node);
        }
        return this.visitChildren(node);
      case 'CallExpression':
        return this.visitCall(node);
      case 'ObjectExpression':
        // A file type in an open or save dialog: { name: 'Audio Files', extensions: ['mp3'] }.
        if (node.properties.some((property) => property.key?.name === 'extensions')) {
          this.recordOnly(node.properties.find((property) => property.key?.name === 'name')?.value);
        }
        return this.visitChildren(node);
      case 'BinaryExpression':
        this.checkComparison(node);
        return this.visitChildren(node);
      default:
        return this.visitChildren(node);
    }
  }

  /** Comparing displayed text with an English literal works in English and silently fails elsewhere. */
  checkComparison(node) {
    if (!/^[!=]==?$/.test(node.operator)) return;
    const [literal, other] = isString(node.left) ? [node.left, node.right] : [node.right, node.left];
    const name = other.name ?? other.property?.name;
    if (isString(literal) && isTextName(name) && isTranslatable(literal.value) && !this.isIgnored(node)) {
      this.conflicts.push({ text: `${name} ${node.operator} ${this.slice(literal)}`, start: node.start });
    }
  }

  visitFunction(node, isText) {
    const parameters = node.params.flatMap((parameter) => this.visit(parameter));
    const body = this.withReturns(isText, () => (
      isText === true && node.body.type !== 'BlockStatement' ? this.visitText(node.body) : this.visit(node.body)
    ));
    return [...parameters, ...body];
  }

  visitNamed(name, value, owner) {
    if (!value) return [];
    if (this.isIgnored(owner)) return [];
    if (typeof name === 'string') {
      if (TEXT_MAP_NAME.test(name)) return this.visitTextMap(value);
      if (isTextName(name)) return this.visitText(value);
      if (DISPLAYED_LATER_NAME.test(name)) this.recordOnly(value);
    }
    return this.visit(value);
  }

  visitTextMap(node) {
    if (node.type === 'ObjectExpression') {
      return node.properties.flatMap((property) => (
        property.type === 'Property' && !this.isIgnored(property) ? this.visitTextMap(property.value) : this.visit(property)
      ));
    }
    if (node.type === 'ArrayExpression') return node.elements.flatMap((element) => (element ? this.visitTextMap(element) : []));
    if (node.type === 'CallExpression' && node.callee.object?.name === 'Object') {
      return node.arguments.flatMap((argument) => this.visitTextMap(argument));
    }
    return this.visitText(node);
  }

  visitCall(node) {
    const { callee, arguments: args } = node;
    if (callee.property?.name === 'showErrorBox') args.forEach((argument) => this.recordOnly(argument));
    if (callee.property?.name === 'push' && !this.isIgnored(node)) {
      const list = callee.object.name ?? callee.object.property?.name;
      if (isTextName(list)) return args.flatMap((argument) => this.visitText(argument));
      if (DISPLAYED_LATER_NAME.test(list || '')) args.forEach((argument) => this.recordOnly(argument));
    }
    if (callee.type === 'Identifier') {
      if (callee.name === 't' && isString(args[0])) {
        this.record(args[0].value, args[0]);
        return args.slice(1).flatMap((argument) => this.visit(argument));
      }
      if (TEXT_SETTER.test(callee.name) && !this.isIgnored(node)) {
        const target = callee.name.slice(3);
        if (isTextName(target) || isTextName(target[0].toLowerCase() + target.slice(1))) {
          return args.flatMap((argument) => this.visitText(argument));
        }
        if (/Errors?$/.test(target)) return args.flatMap((argument) => this.visitText(argument));
      }
    }
    return this.visitChildren(node);
  }

  /** Collects messages without rewriting anything. */
  recordOnly(node) {
    if (node && !isFunction(node)) this.visitText(node);
  }

  visitAttribute(node) {
    if (!node.value) return [];
    const name = node.name.name;
    if (!isTextName(name) || this.isIgnored(node)) return this.visit(node.value);
    if (isString(node.value)) {
      const text = decodeEntities(node.value.value);
      const replacement = this.message([{ text }], node.value);
      return replacement ? [{ start: node.value.start, end: node.value.end, text: `{${replacement}}` }] : [];
    }
    if (node.value.type === 'JSXExpressionContainer') return this.visitText(node.value.expression);
    return this.visit(node.value);
  }

  /** An expression that produces interface text: translate each literal it can produce. */
  visitText(node) {
    if (!node) return [];
    if (isFunction(node)) return this.visitFunction(node, true);
    switch (node.type) {
      case 'Literal':
      case 'TemplateLiteral':
      case 'BinaryExpression': {
        const parts = this.textParts(node);
        const replacement = parts && this.message(parts, node);
        if (replacement) return [{ start: node.start, end: node.end, text: replacement }];
        // No words of its own, as in `${time}${isEstimate ? ' or later' : ''}`: the values may still hold some.
        if (parts) return parts.flatMap((part) => this.visitText(part.node));
        return this.visit(node);
      }
      case 'ConditionalExpression':
        return [...this.visit(node.test), ...this.visitText(node.consequent), ...this.visitText(node.alternate)];
      case 'LogicalExpression':
        return [
          ...(node.operator === '&&' ? this.visit(node.left) : this.visitText(node.left)),
          ...this.visitText(node.right),
        ];
      case 'ParenthesizedExpression':
      case 'AwaitExpression':
        return this.visitText(node.expression ?? node.argument);
      case 'ChainExpression': {
        // The whole chain is the value: `result?.error`, not `result` and then `.error`.
        const edits = this.visitText(node.expression);
        return edits.map((edit) => (edit.start === node.expression.start ? { ...edit, start: node.start, end: node.end } : edit));
      }
      case 'ArrayExpression':
        return node.elements.flatMap((element) => (element ? this.visitText(element) : []));
      case 'CallExpression':
        if (MEMO_CALLS.has(node.callee.name ?? node.callee.property?.name)) {
          return [...this.visitText(node.arguments[0]), ...node.arguments.slice(1).flatMap((argument) => this.visit(argument))];
        }
        if (!node.callee.name && isFunction(node.callee)) return this.visitFunction(node.callee, true);
        if (node.callee.type === 'MemberExpression' && PASS_THROUGH_METHODS.has(node.callee.property.name)) {
          return [...this.visitText(node.callee.object), ...node.arguments.flatMap((argument) => this.visit(argument))];
        }
        return this.visit(node);
      case 'Identifier':
      case 'MemberExpression': {
        const name = node.name ?? (node.computed ? null : node.property.name);
        if (!MESSAGE_VALUE.test(name || '')) return this.visit(node);
        this.helpers.add('__translateMessage');
        return [{ start: node.start, end: node.end, text: `__translateMessage(${this.slice(node)})` }];
      }
      default:
        return this.visit(node);
    }
  }

  /** Splits a string-building expression into text and value parts, or returns null if it builds no string. */
  textParts(node) {
    if (isString(node)) return [{ text: node.value }];
    if (node.type === 'TemplateLiteral') {
      return node.quasis.flatMap((quasi, index) => [
        { text: quasi.value.cooked },
        ...(node.expressions[index] ? [{ node: node.expressions[index] }] : []),
      ]);
    }
    if (node.type === 'BinaryExpression' && node.operator === '+') {
      const left = this.textParts(node.left);
      const right = this.textParts(node.right);
      if (!left && !right) return null;
      return [...(left || [{ node: node.left }]), ...(right || [{ node: node.right }])];
    }
    return null;
  }

  /**
   * Turns parts into a runtime call. A choice between two strings inside a sentence, such as the plural in
   * `${count} song${count === 1 ? '' : 's'}`, becomes one whole sentence per choice, because languages do
   * not share where or how a sentence changes.
   */
  message(parts, owner, { fromMarkup = false } = {}) {
    const conditions = [];
    const branchesOf = (part) => {
      if (part.node?.type !== 'ConditionalExpression') return null;
      const read = (branch) => {
        if (branch.type === 'Literal' && branch.value === null) return fromMarkup ? [] : null;
        const text = this.textParts(branch);
        return text?.some((item) => item.node?.type === 'ConditionalExpression') ? null : text;
      };
      const consequent = read(part.node.consequent);
      const alternate = read(part.node.alternate);
      if (!consequent || !alternate) return null;
      return /\p{L}/u.test([...consequent, ...alternate].map((item) => item.text || '').join('')) ? { consequent, alternate } : null;
    };

    const prepared = parts.map((part) => {
      const branches = branchesOf(part);
      if (!branches) return part;
      const source = this.slice(part.node.test);
      let index = conditions.findIndex((condition) => condition.source === source);
      if (index < 0) {
        if (conditions.length >= MAX_CONDITIONS) return part;
        index = conditions.push({ source, node: part.node.test }) - 1;
      }
      return { ...branches, condition: index };
    });

    const build = (choices) => this.call(prepared.flatMap((part) => (
      part.condition === undefined ? [part] : choices[part.condition] ? part.consequent : part.alternate
    )), owner, { fromMarkup });

    if (!conditions.length) return build([]);
    const choose = (depth, choices) => {
      if (depth === conditions.length) return build(choices);
      const yes = choose(depth + 1, [...choices, true]);
      const no = choose(depth + 1, [...choices, false]);
      if (!yes || !no) return null;
      return `(${this.render(conditions[depth].node)} ? ${yes} : ${no})`;
    };
    const recorded = this.messages.length;
    const result = choose(0, []);
    if (!result) this.messages.length = recorded;
    return result;
  }

  call(parts, owner, { fromMarkup }) {
    let text = '';
    const args = [];
    let hasMarkup = fromMarkup && parts.some((part) => part.node);
    const append = (items) => {
      for (const item of items) {
        if (item.text !== undefined) {
          text += item.text;
        } else if (item.wrapper) {
          const index = args.push(null) - 1;
          text += `<${index}>`;
          append(item.children);
          text += `</${index}>`;
          args[index] = item.wrapper;
          hasMarkup = true;
        } else {
          text += `{${args.length}}`;
          args.push(this.render(item.node, item.node.type.startsWith('JSX') ? undefined : this.visitText(item.node)));
        }
      }
    };
    append(parts);

    const [, before, message, after] = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
    if (!isTranslatable(message, { fromMarkup })) return null;
    this.record(message, owner);

    const helper = hasMarkup ? '__rich' : '__t';
    this.helpers.add(helper);
    const invocation = `${helper}(${JSON.stringify(message)}${args.length ? `, [${args.join(', ')}]` : ''})`;
    if (!before && !after) return invocation;
    if (hasMarkup) return `<>${before && `{${JSON.stringify(before)}}`}{${invocation}}${after && `{${JSON.stringify(after)}}`}</>`;
    return `(${before ? `${JSON.stringify(before)} + ` : ''}${invocation}${after ? ` + ${JSON.stringify(after)}` : ''})`;
  }

  elementName(node) { return node.openingElement?.name?.name; }

  containsMarkup(node) {
    return node.type === 'JSXElement' || node.type === 'JSXFragment' || this.children(node).some((child) => this.containsMarkup(child));
  }

  /** An element such as <strong> that holds only text and simple values, so a sentence can run through it. */
  inlineParts(node) {
    if (node.type !== 'JSXElement' || !node.closingElement || VERBATIM_ELEMENTS.has(this.elementName(node)) || this.isIgnored(node)) return null;
    const parts = [];
    for (const child of node.children) {
      if (child.type === 'JSXText') parts.push({ text: cleanJsxText(child.value) });
      else if (child.type === 'JSXExpressionContainer' && isString(child.expression)) parts.push({ text: child.expression.value });
      else if (child.type === 'JSXExpressionContainer' && !this.containsMarkup(child) && child.expression.type !== 'JSXEmptyExpression') parts.push({ node: child.expression });
      else return null;
    }
    if (!parts.some((part) => /\p{L}/u.test(part.text || ''))) return null;
    const opening = this.render(node.openingElement);
    return { wrapper: `(__c) => ${opening}{__c}${this.slice(node.closingElement)}`, children: parts };
  }

  visitMarkup(node) {
    const edits = node.openingElement ? this.visit(node.openingElement) : [];
    if (VERBATIM_ELEMENTS.has(this.elementName(node)) || (node.openingElement && this.isIgnored(node) && node.children.every((child) => child.type === 'JSXText'))) {
      return [...edits, ...node.children.filter((child) => child.type !== 'JSXText').flatMap((child) => this.visit(child))];
    }

    const items = node.children.map((child) => {
      if (child.type === 'JSXText') return { child, text: cleanJsxText(child.value) };
      if (child.type === 'JSXExpressionContainer') {
        if (child.expression.type === 'JSXEmptyExpression') return { child, isBoundary: true };
        if (isString(child.expression)) return { child, text: child.expression.value };
        return { child, node: child.expression, isMarkup: this.containsMarkup(child.expression) };
      }
      return { child, element: child };
    });
    const hasWords = (item) => item.text !== undefined && /\p{L}{2,}/u.test(item.text);
    const isEdge = (item) => item.text !== undefined ? item.text.trim() !== '' : Boolean(item.node && !item.isMarkup);

    let index = 0;
    while (index < items.length) {
      if (items[index].isBoundary) { index += 1; continue; }
      let end = index;
      while (end < items.length && !items[end].isBoundary) end += 1;
      edits.push(...this.visitRun(items.slice(index, end), { hasWords, isEdge }));
      index = end;
    }
    return edits;
  }

  visitRun(run, { hasWords, isEdge }) {
    const fallback = () => run.flatMap((item) => (item.node ? this.visitText(item.node) : this.visit(item.child)));
    if (!run.some(hasWords)) return fallback();
    let first = run.findIndex(isEdge);
    let last = run.findLastIndex(isEdge);
    const isVerbatim = (item) => item.text !== undefined && !hasWords(item);
    // Separators such as "·" at an edge are layout, not part of the sentence.
    while (first < last && isVerbatim(run[first]) && /^[\s·•|–—-]+$/.test(run[first].text)) first += 1;
    while (last > first && isVerbatim(run[last]) && /^[\s·•|–—-]+$/.test(run[last].text)) last -= 1;

    // <strong>{name}</strong> will replace…: the sentence starts or ends inside the neighbouring element.
    const isInline = (item) => item?.element && INLINE_ELEMENTS.has(this.elementName(item.element));
    const isSpace = (item) => item?.text !== undefined && !item.text.trim();
    const before = isSpace(run[first - 1]) ? first - 2 : first - 1;
    const after = isSpace(run[last + 1]) ? last + 2 : last + 1;
    if (isInline(run[before]) && /^\s*[\p{Ll},;]/u.test(run[first].text || '')) first = before;
    if (isInline(run[after]) && /[^\s.!?:…·•|]\s*$/u.test(run[last].text || '') && (after > last + 1 || /\s$/.test(run[last].text))) last = after;

    const sentence = run.slice(first, last + 1);
    const parts = sentence.map((item) => {
      if (item.text !== undefined) return { text: item.text };
      if (item.node) return { node: item.node };
      return this.inlineParts(item.element) || { node: item.element };
    });
    const outside = [...run.slice(0, first), ...run.slice(last + 1)].flatMap((item) => (item.node ? this.visitText(item.node) : this.visit(item.child)));
    const replacement = this.message(parts, sentence[0].child, { fromMarkup: true });
    if (!replacement) return fallback();
    return [...outside, {
      start: sentence[0].child.start,
      end: sentence.at(-1).child.end,
      text: `{${replacement}}`,
    }];
  }
}

export function analyzeSource(code, { isModule = true } = {}) {
  const program = parseAst(code, { lang: 'jsx', sourceType: isModule ? 'module' : 'script' });
  const analyzer = new Analyzer(code);
  const edits = analyzer.visit(program).sort((a, b) => a.start - b.start);
  const withLine = ({ start, ...entry }) => ({ ...entry, line: code.slice(0, start).split('\n').length });
  const messages = analyzer.messages.map(withLine);
  return { edits, messages, conflicts: analyzer.conflicts.map(withLine), helpers: analyzer.helpers };
}

/** Vite plugin: applies the translations to the renderer's own source, in development and in builds. */
export function translateInterfaceText({ root, runtime }) {
  const base = root.replace(/\\/g, '/').replace(/\/$/, '');
  const runtimePath = runtime.replace(/\\/g, '/');
  const isOwnSource = (file) => (file.startsWith(`${base}/src/`) || file.startsWith(`${base}/shared/`)) && /\.jsx?$/.test(file) && file !== runtimePath && file !== `${base}/shared/i18n.js` && !CONTENT_SOURCES.test(file);

  return {
    name: 'lyricdisplay-translate-interface-text',
    enforce: 'pre',
    transform(code, id) {
      const [file, query] = id.split('?');
      if (query && /(?:^|&)(?:raw|url|worker)/.test(query)) return null;
      if (!isOwnSource(file.replace(/\\/g, '/'))) return null;
      const { edits, helpers } = analyzeSource(code);
      if (!edits.length || !helpers.size) return null;
      const output = new MagicString(code);
      for (const edit of edits) output.overwrite(edit.start, edit.end, edit.text);
      output.append(`\nimport { ${[...helpers].map((name) => `${name.slice(2)} as ${name}`).join(', ')} } from ${JSON.stringify(runtimePath)};\n`);
      return { code: output.toString(), map: output.generateMap({ hires: true, source: file }) };
    },
  };
}

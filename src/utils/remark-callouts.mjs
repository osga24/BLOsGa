// Obsidian / GitHub callouts (`> [!tip] Title`) → <div class="tip">, styled in prose.css.
const ALIASES = {
  info: ["info", "abstract", "summary", "tldr", "todo"],
  note: ["note", "example", "quote", "cite", "question", "help", "faq"],
  tip: ["tip", "hint", "important"],
  success: ["success", "check", "done"],
  warning: ["warning", "caution", "attention"],
  danger: ["danger", "error", "failure", "fail", "missing", "bug"],
};
const CLASS = Object.fromEntries(
  Object.entries(ALIASES).flatMap(([cls, names]) => names.map((name) => [name, cls])),
);
const MARKER = /^\[!(\w+)\][+-]?[ \t]*(.*)(?:\n|$)/;

function convert(node) {
  const para = node.children[0];
  const text = para?.type === "paragraph" ? para.children[0] : undefined;
  const match = text?.type === "text" && MARKER.exec(text.value);
  if (!match) return;

  const [marker, type, title] = match;
  text.value = text.value.slice(marker.length);
  if (!text.value) para.children.shift();
  if (!para.children.length) node.children.shift();

  node.data = {
    hName: "div",
    hProperties: { className: [CLASS[type.toLowerCase()] ?? "note"], dataTitle: title.trim() || undefined },
  };
}

function walk(node) {
  if (node.type === "blockquote") convert(node);
  node.children?.forEach(walk);
}

export function remarkCallouts() {
  return walk;
}

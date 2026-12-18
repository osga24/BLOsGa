import path from "node:path";
import { slug } from "github-slugger";

// Obsidian's relative note links (`../netbird-selfhost/index.md#Some%20Heading`)
// → site URLs (`/posts/netbird-selfhost/#some-heading`). Heading ids use the same slugger as Astro.
// Pages live at <vault>/<slug>/index.md; /now versions at <vault>/now/archive/<date>/index.md.
const ARCHIVE = /[\\/]now[\\/]archive[\\/][^\\/]+[\\/]index\.md$/;

function locate(source) {
  const archived = source.match(ARCHIVE);
  return archived
    ? { vault: source.slice(0, archived.index), archived: true }
    : { vault: path.dirname(path.dirname(source)), archived: false };
}

function pageUrl(id) {
  const [first, second, third, ...rest] = id.split(path.sep);
  if (!first || first === ".." || rest.length) return null;
  if (first === "now" && !second) return "/now/";
  if (first === "now" && second === "archive" && third) return `/now/archive/${third}/`;
  return second ? null : `/posts/${first}/`;
}

function anchor(hash) {
  if (!hash || hash.startsWith("^")) return "";
  try {
    return `#${slug(decodeURIComponent(hash))}`;
  } catch {
    return `#${hash}`;
  }
}

function decode(file) {
  try {
    return decodeURI(file);
  } catch {
    return file;
  }
}

function rewriteLink(url, source, { vault, archived }) {
  if (!url || /^[a-z][a-z\d+.-]*:|^\/|^\?/i.test(url)) return url;
  const [file, hash] = url.split(/#(.*)/s);
  if (!file) return anchor(hash) || url;

  if (path.posix.basename(file) !== "index.md") {
    // A version is written for /now/, so web paths like `../posts/x/` point the same from its archive page.
    if (!archived) return url;
    const resolved = new URL(url, "https://_/now/");
    return resolved.pathname + resolved.search + resolved.hash;
  }

  const target = path.resolve(path.dirname(source), decode(file));
  const page = pageUrl(path.relative(vault, path.dirname(target)));
  return page ? page + anchor(hash) : url;
}

export function remarkObsidianLinks() {
  return function (tree, file) {
    if (!file.path) return;
    const where = locate(file.path);
    const walk = (node) => {
      if (node.type === "link" || node.type === "definition") node.url = rewriteLink(node.url, file.path, where);
      node.children?.forEach(walk);
    };
    walk(tree);
  };
}

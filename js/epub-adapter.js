const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'head', 'title', 'svg']);
const BLOCK_TAGS = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'li', 'blockquote', 'div', 'pre', 'td', 'th', 'dt', 'dd', 'figcaption', 'section', 'article'
]);

function hasSkippedAncestor(node) {
  let cur = node.parentElement;
  while (cur) {
    if (SKIP_TAGS.has(cur.localName?.toLowerCase() || cur.tagName.toLowerCase())) {
      return true;
    }
    cur = cur.parentElement;
  }
  return false;
}

function getBlockContainer(node, root) {
  let cur = node.parentElement;
  while (cur && cur !== root) {
    const tag = cur.localName?.toLowerCase() || cur.tagName.toLowerCase();
    if (BLOCK_TAGS.has(tag)) return cur;
    cur = cur.parentElement;
  }
  return root;
}

export function extractEpubChapterTokens(xhtml) {
  const raw = String(xhtml || '');
  if (!raw.trim()) return { tokens: [], paraStarts: [] };

  const parser = new DOMParser();
  let doc = parser.parseFromString(raw, 'application/xhtml+xml');
  if (doc.querySelector('parsererror')) {
    doc = parser.parseFromString(raw, 'text/html');
  }

  const root = doc.body || doc.documentElement;
  if (!root) return { tokens: [], paraStarts: [] };

  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const tokens = [];
  const paraStarts = [];
  let lastBlock = null;
  let currentNode = walker.nextNode();

  while (currentNode) {
    if (!hasSkippedAncestor(currentNode)) {
      const text = currentNode.nodeValue || '';
      const words = text.trim().split(/\s+/);
      if (words.length > 0 && words[0] !== '') {
        const block = getBlockContainer(currentNode, root);
        if (block !== lastBlock) {
          paraStarts.push(tokens.length);
          lastBlock = block;
        }
        for (let i = 0; i < words.length; i += 1) {
          if (words[i]) tokens.push(words[i]);
        }
      }
    }
    currentNode = walker.nextNode();
  }

  if (paraStarts.length === 0 && tokens.length > 0) {
    paraStarts.push(0);
  }

  return { tokens, paraStarts };
}

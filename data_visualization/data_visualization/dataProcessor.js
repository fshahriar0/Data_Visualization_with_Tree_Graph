// Data processor class - minimal, robust version of your original
class DataProcessor {
  constructor() {
    this.currentData = null;
    this.treeData = null;
    this.graphData = null;
    console.log('Data processor initialized');
  }

  async processFile(file) {
    try {
      const text = await file.text();
      const name = (file.name || '').toLowerCase();
      console.log(`[DP] Processing file: ${file.name} (${text.length} chars)`);

      if (name.endsWith('.csv')) {
        // Auto-detect delimiter ; or ,
        const delim = this._detectDelimiter(text);
        console.log('[DP] Detected delimiter:', delim);

        const raw = d3.dsvFormat(delim).parse(text, d3.autoType);
        if (!raw || raw.length === 0) {
          console.warn('[DP] Empty CSV');
          return { success: false, error: 'Empty CSV' };
        }

        // Normalize headers to upper-case keys for easy matching
        const norm = this._normalizeRows(raw);
        this.currentData = norm;
        console.log('[DP] First row keys:', Object.keys(norm[0]));

        // --- Decide schema (like your original) ---
        // PATH schema (ENG_ID + PATH) — accept either upper or lower names
        if ('PATH' in norm[0] && ('ENG_ID' in norm[0] || 'ENGINE_ID' in norm[0])) {
          console.log('[DP] PATH CSV detected');
          this.treeData = this.buildTreeFromCSVPath(norm);
        }
        // Parent/Child schema
        else if ('PARENT_ITEM' in norm[0] && 'CHILD_ITEM' in norm[0]) {
          console.log('[DP] parent_item/child_item CSV detected');
          this.treeData = this.buildTreeFromParentChild(norm);
        }
        else {
          console.error('[DP] Unsupported CSV structure. First row:', norm[0]);
          throw new Error('Unsupported CSV structure');
        }

        this.graphData = this.buildGraphFromTree(this.treeData);
        return { success: true, data: norm };

      } else if (name.endsWith('.json')) {
        console.log('[DP] JSON detected');
        const data = JSON.parse(text);
        this.currentData = data;
        this.treeData = this.buildTreeFromJSON(data);
        this.graphData = this.buildGraphFromJSON(data);
        return { success: true, data };
      } else {
        throw new Error('Unsupported file format');
      }
    } catch (error) {
      console.error('[DP] processFile error:', error);
      return { success: false, error: error.message };
    }
  }

  // ---------- helpers ----------

  _detectDelimiter(text) {
    const header = text.split(/\r?\n/).find(l => l && !l.startsWith('#')) || '';
    const commas = (header.match(/,/g) || []).length;
    const semis  = (header.match(/;/g) || []).length;
    return semis > commas ? ';' : ',';
  }

  _normalizeRows(rows) {
    // Map keys to uppercase, strip spaces/punctuations so we can match reliably
    const mapKey = k => String(k).trim().replace(/\s+/g, '_').replace(/[^\w]/g, '_').toUpperCase();

    return rows.map(r => {
      const out = {};
      for (const k in r) out[mapKey(k)] = r[k];

      // Common aliases
      if (out.ENGINE_ID === undefined && out.ENG_ID !== undefined) out.ENGINE_ID = out.ENG_ID;
      if (out.PARENT_ITEM === undefined && out.PARENT !== undefined) out.PARENT_ITEM = out.PARENT;
      if (out.CHILD_ITEM  === undefined && out.CHILD  !== undefined) out.CHILD_ITEM  = out.CHILD;

      // Normalize PATH to string if present
      if (out.PATH !== undefined && out.PATH !== null) out.PATH = String(out.PATH);

      return out;
    });
  }

  // ---------- your original builders, adjusted to normalized keys ----------

  buildTreeFromCSVPath(raw) {
    // raw uses normalized UPPER keys
    const rootId = String(raw[0].ENGINE_ID || 'ROOT').trim();
    const rootObj = { name: rootId, children: [] };

    const insertPath = (parts) => {
      let node = rootObj;
      for (let i = 1; i < parts.length; i++) {
        const part = String(parts[i]).trim();
        if (!part) continue;
        let child = (node.children || []).find(c => c.name === part);
        if (!child) {
          child = { name: part, children: [] };
          node.children.push(child);
        }
        node = child;
      }
    };

    raw.forEach((row, i) => {
      const rawPath = row.PATH ?? '';
      const pathParts = String(rawPath).split('->').map(s => String(s || '').trim()).filter(Boolean);
      const fullPath = [rootId, ...pathParts];
      if (i < 3) console.log('[DP] PATH row', i + 1, ':', fullPath.join(' -> '));
      insertPath(fullPath);
    });

    return rootObj;
  }

  buildTreeFromParentChild(raw) {
    // raw uses normalized UPPER keys
    const nodeMap = new Map();

    raw.forEach(row => {
      const parentId = String(row.PARENT_ITEM || '').trim();
      const childId  = String(row.CHILD_ITEM  || '').trim();
      if (!parentId && !childId) return;

      if (!nodeMap.has(parentId)) nodeMap.set(parentId, { name: parentId || 'Root', children: [] });
      if (!nodeMap.has(childId))  nodeMap.set(childId,  { name: childId,  children: [] });

      if (parentId && childId) nodeMap.get(parentId).children.push(nodeMap.get(childId));
    });

    // Find a root (a parent that is never a child)
    const allChildren = new Set(raw.map(r => String(r.CHILD_ITEM || '').trim()).filter(Boolean));
    let root = null;
    for (const row of raw) {
      const pid = String(row.PARENT_ITEM || '').trim();
      if (pid && !allChildren.has(pid)) {
        root = nodeMap.get(pid);
        break;
      }
    }

    if (!root) {
      console.warn('[DP] No unique root found; using virtual Root with all nodes.');
      root = { name: 'Root', children: Array.from(nodeMap.values()) };
    }

    return root;
  }

  buildGraphFromTree(tree) {
    const nodeMap = new Map();
    const links = [];

    const traverse = (node, parentId = null) => {
      const nodeId = node.name;
      if (!nodeMap.has(nodeId)) nodeMap.set(nodeId, { id: nodeId, name: node.name, data: node });
      if (parentId) links.push({ source: parentId, target: nodeId });
      (node.children || []).forEach(child => traverse(child, nodeId));
    };

    traverse(tree);
    console.log('[DP] Graph:', nodeMap.size, 'nodes,', links.length, 'links');
    return { nodes: Array.from(nodeMap.values()), links };
  }

  buildTreeFromJSON(data = this.currentData) {
    if (data && data.children) return data;
    if (Array.isArray(data)) return { name: 'Root', children: data };
    return { name: 'Root', children: [data] };
  }

  buildGraphFromJSON(data = this.currentData) {
    if (data && data.nodes && data.links) return data;
    if (data && data.children) return this.buildGraphFromTree(data);
    return { nodes: [{ id: 'root', name: 'Root' }], links: [] };
  }
}

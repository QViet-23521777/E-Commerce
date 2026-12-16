export type Edge = {
  from: string;
  to: string;
  mode: "road" | "air" | "sea";
  durationMin: number;
};

// Array-based Dijkstra on durationMin; the hub graph is tiny.
export const shortestPath = (edges: Edge[], from: string, to: string): Edge[] | null => {
  if (from === to) return [];
  const dist = new Map<string, number>([[from, 0]]);
  const prev = new Map<string, Edge>();
  const done = new Set<string>();

  for (;;) {
    let u: string | null = null;
    let best = Infinity;
    for (const [node, d] of dist) {
      if (!done.has(node) && d < best) {
        u = node;
        best = d;
      }
    }
    if (u === null) return null;
    if (u === to) break;
    done.add(u);
    for (const e of edges) {
      if (e.from !== u || done.has(e.to)) continue;
      const nd = best + e.durationMin;
      if (nd < (dist.get(e.to) ?? Infinity)) {
        dist.set(e.to, nd);
        prev.set(e.to, e);
      }
    }
  }

  const path: Edge[] = [];
  for (let cur = to; cur !== from; ) {
    const e = prev.get(cur)!;
    path.unshift(e);
    cur = e.from;
  }
  return path;
};

export interface TreeCanvasLayoutNode {
  children: readonly TreeCanvasLayoutNode[];
  id: string;
}

export interface TreeCanvasSize {
  height: number;
  width: number;
}

export interface TreeCanvasPoint {
  x: number;
  y: number;
}

export interface TreeCanvasRect extends TreeCanvasPoint, TreeCanvasSize {}

export interface TreeCanvasEdge {
  childId: string;
  from: TreeCanvasPoint;
  parentId: string;
  to: TreeCanvasPoint;
}

export interface TreeCanvasLayout {
  edges: TreeCanvasEdge[];
  height: number;
  nodes: ReadonlyMap<string, TreeCanvasRect>;
  width: number;
}

/**
 * The edge is deliberately routed through the free level band between two
 * cards. A card's bottom/top midpoint is the only attachment point; callers
 * therefore never need to derive a second, potentially inconsistent path.
 */
export function treeCanvasConnectorPath(edge: TreeCanvasEdge): string {
  const middleY = edge.from.y + (edge.to.y - edge.from.y) * 0.52;
  return `M ${edge.from.x} ${edge.from.y} C ${edge.from.x} ${middleY}, ${edge.to.x} ${middleY}, ${edge.to.x} ${edge.to.y}`;
}

export const TREE_CANVAS_CARD_SIZE: TreeCanvasSize = {
  // The measured size replaces this reserve as soon as the card mounts. Keep
  // the first layout aligned with the fixed prototype-derived card rather
  // than briefly fitting an obsolete generic-card footprint.
  height: 170,
  width: 230,
};

const HORIZONTAL_SIBLING_GAP = 72;
const VERTICAL_LEVEL_GAP = 72;
const CANVAS_PADDING = 48;

function sizeFor(
  nodeId: string,
  measurements: ReadonlyMap<string, TreeCanvasSize>,
): TreeCanvasSize {
  const measured = measurements.get(nodeId);
  return {
    height:
      measured !== undefined && measured.height > 0
        ? measured.height
        : TREE_CANVAS_CARD_SIZE.height,
    width:
      measured !== undefined && measured.width > 0
        ? measured.width
        : TREE_CANVAS_CARD_SIZE.width,
  };
}

/**
 * Projects an ordered tree into deterministic, non-overlapping card bounds.
 * A subtree owns a horizontal band, with its parent centered over the span of
 * its descendants. Depth owns the vertical axis: roots are at the top and
 * descendants extend downward. No Node coordinate is durable product state.
 */
export function layoutTreeCanvas(
  roots: readonly TreeCanvasLayoutNode[],
  measurements: ReadonlyMap<string, TreeCanvasSize> = new Map(),
): TreeCanvasLayout {
  const dimensions = new Map<string, TreeCanvasSize>();
  const depthHeights = new Map<number, number>();
  const subtreeWidths = new Map<string, number>();

  const prepare = (node: TreeCanvasLayoutNode, depth: number): number => {
    const size = sizeFor(node.id, measurements);
    dimensions.set(node.id, size);
    depthHeights.set(
      depth,
      Math.max(depthHeights.get(depth) ?? 0, size.height),
    );
    const childrenWidth = node.children.reduce(
      (total, child, index) =>
        total +
        prepare(child, depth + 1) +
        (index === 0 ? 0 : HORIZONTAL_SIBLING_GAP),
      0,
    );
    const subtreeWidth = Math.max(size.width, childrenWidth);
    subtreeWidths.set(node.id, subtreeWidth);
    return subtreeWidth;
  };

  roots.forEach((root) => prepare(root, 0));

  const yByDepth = new Map<number, number>();
  let nextY = CANVAS_PADDING;
  for (let depth = 0; depth < depthHeights.size; depth += 1) {
    yByDepth.set(depth, nextY);
    nextY += (depthHeights.get(depth) ?? 0) + VERTICAL_LEVEL_GAP;
  }

  const nodes = new Map<string, TreeCanvasRect>();
  const edges: TreeCanvasEdge[] = [];
  const place = (
    node: TreeCanvasLayoutNode,
    depth: number,
    bandLeft: number,
  ): void => {
    const size = dimensions.get(node.id)!;
    const subtreeWidth = subtreeWidths.get(node.id)!;
    const rect: TreeCanvasRect = {
      height: size.height,
      width: size.width,
      x: bandLeft + (subtreeWidth - size.width) / 2,
      y: yByDepth.get(depth)!,
    };
    nodes.set(node.id, rect);

    const childrenWidth = node.children.reduce(
      (total, child, index) =>
        total +
        subtreeWidths.get(child.id)! +
        (index === 0 ? 0 : HORIZONTAL_SIBLING_GAP),
      0,
    );
    let childLeft = bandLeft + (subtreeWidth - childrenWidth) / 2;
    for (const child of node.children) {
      place(child, depth + 1, childLeft);
      const childRect = nodes.get(child.id)!;
      edges.push({
        childId: child.id,
        from: { x: rect.x + rect.width / 2, y: rect.y + rect.height },
        parentId: node.id,
        to: { x: childRect.x + childRect.width / 2, y: childRect.y },
      });
      childLeft += subtreeWidths.get(child.id)! + HORIZONTAL_SIBLING_GAP;
    }
  };

  let rootLeft = CANVAS_PADDING;
  for (const root of roots) {
    place(root, 0, rootLeft);
    rootLeft += subtreeWidths.get(root.id)! + HORIZONTAL_SIBLING_GAP;
  }

  const maxRight = Math.max(
    CANVAS_PADDING,
    ...Array.from(nodes.values(), (node) => node.x + node.width),
  );
  const maxBottom = Math.max(
    CANVAS_PADDING,
    ...Array.from(nodes.values(), (node) => node.y + node.height),
  );
  return {
    edges,
    height: maxBottom + CANVAS_PADDING,
    nodes,
    width: maxRight + CANVAS_PADDING,
  };
}

export function canvasRectsOverlap(
  left: TreeCanvasRect,
  right: TreeCanvasRect,
): boolean {
  return (
    left.x < right.x + right.width &&
    left.x + left.width > right.x &&
    left.y < right.y + right.height &&
    left.y + left.height > right.y
  );
}

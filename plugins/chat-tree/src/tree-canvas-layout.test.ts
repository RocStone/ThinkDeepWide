import { describe, expect, it } from "vitest";
import {
  canvasRectsOverlap,
  layoutTreeCanvas,
  treeCanvasConnectorPath,
  type TreeCanvasLayout,
  type TreeCanvasLayoutNode,
  type TreeCanvasRect,
  type TreeCanvasSize,
} from "./tree-canvas-layout.js";

const threeNodeTree: readonly TreeCanvasLayoutNode[] = [
  {
    id: "root",
    children: [
      { id: "left", children: [] },
      { id: "right", children: [] },
    ],
  },
];

const fifteenNodeTree: readonly TreeCanvasLayoutNode[] = [
  {
    id: "root",
    children: [
      {
        id: "history",
        children: [
          { id: "source", children: [{ id: "exact", children: [] }] },
          { id: "recovery", children: [] },
        ],
      },
      {
        id: "product",
        children: [{ id: "model", children: [] }],
      },
      {
        id: "interface",
        children: [
          {
            id: "canvas",
            children: [
              { id: "fit", children: [] },
              { id: "zoom", children: [] },
            ],
          },
          { id: "cards", children: [] },
        ],
      },
      {
        id: "acceptance",
        children: [
          { id: "desktop", children: [] },
          { id: "remote", children: [] },
        ],
      },
    ],
  },
];

const variedMeasurements = new Map<string, TreeCanvasSize>([
  ["root", { width: 310, height: 170 }],
  ["history", { width: 260, height: 540 }],
  ["source", { width: 330, height: 220 }],
  ["exact", { width: 240, height: 450 }],
  ["recovery", { width: 280, height: 260 }],
  ["product", { width: 290, height: 200 }],
  ["model", { width: 350, height: 310 }],
  ["interface", { width: 275, height: 360 }],
  ["canvas", { width: 320, height: 240 }],
  ["fit", { width: 250, height: 490 }],
  ["zoom", { width: 300, height: 190 }],
  ["cards", { width: 290, height: 280 }],
  ["acceptance", { width: 340, height: 210 }],
  ["desktop", { width: 260, height: 410 }],
  ["remote", { width: 315, height: 230 }],
]);

function cardCenterX(rect: TreeCanvasRect): number {
  return rect.x + rect.width / 2;
}

function cardCenterY(rect: TreeCanvasRect): number {
  return rect.y + rect.height / 2;
}

function subtreeIds(node: TreeCanvasLayoutNode): readonly string[] {
  return [node.id, ...node.children.flatMap(subtreeIds)];
}

function descendantSpan(
  layout: TreeCanvasLayout,
  node: TreeCanvasLayoutNode,
): { left: number; right: number } {
  const descendants = node.children
    .flatMap(subtreeIds)
    .map((id) => layout.nodes.get(id)!);
  return {
    left: Math.min(...descendants.map((rect) => rect.x)),
    right: Math.max(...descendants.map((rect) => rect.x + rect.width)),
  };
}

function expectCompleteCardsNotToOverlap(layout: TreeCanvasLayout): void {
  const rects = Array.from(layout.nodes.values());
  for (let left = 0; left < rects.length; left += 1) {
    for (let right = left + 1; right < rects.length; right += 1) {
      expect(canvasRectsOverlap(rects[left]!, rects[right]!)).toBe(false);
    }
  }
}

function expectTopDownTopology(
  layout: TreeCanvasLayout,
  roots: readonly TreeCanvasLayoutNode[],
): void {
  const visit = (node: TreeCanvasLayoutNode): void => {
    const parent = layout.nodes.get(node.id)!;
    if (node.children.length > 0) {
      const span = descendantSpan(layout, node);
      expect(cardCenterX(parent)).toBeCloseTo((span.left + span.right) / 2, 8);
    }

    const children = node.children.map((child) => ({
      child,
      rect: layout.nodes.get(child.id)!,
    }));
    for (let index = 1; index < children.length; index += 1) {
      expect(cardCenterX(children[index - 1]!.rect)).toBeLessThan(
        cardCenterX(children[index]!.rect),
      );
    }

    for (const { child, rect } of children) {
      expect(parent.y + parent.height).toBeLessThanOrEqual(rect.y);
      expect(cardCenterY(parent)).toBeLessThan(cardCenterY(rect));
      visit(child);
    }
  };

  roots.forEach(visit);
}

describe("layoutTreeCanvas", () => {
  it("places a three-card tree top-to-bottom with the root centered over its descendants", () => {
    const layout = layoutTreeCanvas(
      threeNodeTree,
      new Map([
        ["root", { width: 300, height: 190 }],
        ["left", { width: 260, height: 480 }],
        ["right", { width: 340, height: 230 }],
      ]),
    );

    expectTopDownTopology(layout, threeNodeTree);
    expectCompleteCardsNotToOverlap(layout);
  });

  it("keeps all complete 15-card bounds non-overlapping in deterministic top-down depth bands", () => {
    const first = layoutTreeCanvas(fifteenNodeTree, variedMeasurements);
    const second = layoutTreeCanvas(fifteenNodeTree, variedMeasurements);

    expect(first).toEqual(second);
    expect(first.nodes).toHaveLength(15);
    expectTopDownTopology(first, fifteenNodeTree);
    expectCompleteCardsNotToOverlap(first);
  });

  it("keeps sibling order stable when a dynamically inserted subtree is appended", () => {
    const initial: readonly TreeCanvasLayoutNode[] = [
      {
        id: "root",
        children: [
          {
            id: "alpha",
            children: [
              { id: "alpha-one", children: [] },
              { id: "alpha-two", children: [] },
            ],
          },
          { id: "beta", children: [{ id: "beta-one", children: [] }] },
          { id: "gamma", children: [] },
        ],
      },
    ];
    const inserted: readonly TreeCanvasLayoutNode[] = [
      {
        id: "root",
        children: [
          {
            id: "alpha",
            children: [
              { id: "alpha-one", children: [] },
              { id: "alpha-two", children: [] },
              {
                id: "alpha-new",
                children: [{ id: "alpha-new-child", children: [] }],
              },
            ],
          },
          { id: "beta", children: [{ id: "beta-one", children: [] }] },
          { id: "gamma", children: [] },
        ],
      },
    ];
    const measurements = new Map<string, TreeCanvasSize>([
      ["root", { width: 280, height: 180 }],
      ["alpha", { width: 300, height: 260 }],
      ["alpha-one", { width: 260, height: 340 }],
      ["alpha-two", { width: 330, height: 210 }],
      ["alpha-new", { width: 290, height: 300 }],
      ["alpha-new-child", { width: 250, height: 240 }],
      ["beta", { width: 310, height: 230 }],
      ["beta-one", { width: 270, height: 280 }],
      ["gamma", { width: 320, height: 200 }],
    ]);

    const before = layoutTreeCanvas(initial, measurements);
    const after = layoutTreeCanvas(inserted, measurements);
    const rootSiblingOrder = ["alpha", "beta", "gamma"];
    const alphaSiblingOrder = ["alpha-one", "alpha-two", "alpha-new"];

    for (const layout of [before, after]) {
      expectTopDownTopology(layout, layout === before ? initial : inserted);
      expectCompleteCardsNotToOverlap(layout);
    }
    for (const order of [rootSiblingOrder, alphaSiblingOrder]) {
      const layout = order === alphaSiblingOrder ? after : before;
      const centers = order.map((id) => cardCenterX(layout.nodes.get(id)!));
      expect(centers).toEqual([...centers].sort((left, right) => left - right));
    }
    expect(cardCenterX(after.nodes.get("alpha-two")!)).toBeLessThan(
      cardCenterX(after.nodes.get("alpha-new")!),
    );
  });

  it("attaches every connector from the parent bottom edge to the child top edge", () => {
    const layout = layoutTreeCanvas(fifteenNodeTree, variedMeasurements);

    expect(layout.edges).toHaveLength(14);
    for (const edge of layout.edges) {
      const parent = layout.nodes.get(edge.parentId)!;
      const child = layout.nodes.get(edge.childId)!;
      expect(edge.from).toEqual({
        x: parent.x + parent.width / 2,
        y: parent.y + parent.height,
      });
      expect(edge.to).toEqual({
        x: child.x + child.width / 2,
        y: child.y,
      });
      expect(treeCanvasConnectorPath(edge)).toBe(
        `M ${edge.from.x} ${edge.from.y} C ${edge.from.x} ${edge.from.y + (edge.to.y - edge.from.y) * 0.52}, ${edge.to.x} ${edge.from.y + (edge.to.y - edge.from.y) * 0.52}, ${edge.to.x} ${edge.to.y}`,
      );
    }
  });

  it("keeps connector curves outside every unrelated card interior", () => {
    const layout = layoutTreeCanvas(fifteenNodeTree, variedMeasurements);

    for (const edge of layout.edges) {
      const parent = layout.nodes.get(edge.parentId)!;
      const child = layout.nodes.get(edge.childId)!;
      expect(edge.from.y).toBe(parent.y + parent.height);
      expect(edge.to.y).toBe(child.y);
      const middleY = edge.from.y + (edge.to.y - edge.from.y) * 0.52;
      for (let step = 1; step < 100; step += 1) {
        const t = step / 100;
        const inverse = 1 - t;
        const point = {
          x:
            inverse ** 3 * edge.from.x +
            3 * inverse ** 2 * t * edge.from.x +
            3 * inverse * t ** 2 * edge.to.x +
            t ** 3 * edge.to.x,
          y:
            inverse ** 3 * edge.from.y +
            3 * inverse ** 2 * t * middleY +
            3 * inverse * t ** 2 * middleY +
            t ** 3 * edge.to.y,
        };
        for (const rect of layout.nodes.values()) {
          if (rect === parent || rect === child) continue;
          const inside =
            point.x > rect.x &&
            point.x < rect.x + rect.width &&
            point.y > rect.y &&
            point.y < rect.y + rect.height;
          expect(inside).toBe(false);
        }
      }
    }
  });
});

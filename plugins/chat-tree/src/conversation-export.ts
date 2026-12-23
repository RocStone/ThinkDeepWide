export interface ConversationExportNode {
  nodeId: string;
  parentNodeId: string | null;
  title: string;
  prompt: string;
  response: string;
  order: number;
}

export interface ConversationExportLabels {
  branch: string;
  conversation: string;
  node: string;
  prompt: string;
  response: string;
}

export const DEFAULT_CONVERSATION_EXPORT_LABELS: ConversationExportLabels = {
  branch: "Branch",
  conversation: "Conversation",
  node: "Node",
  prompt: "User",
  response: "Assistant",
};

export interface ConversationPathMarkdownInput {
  labels?: Partial<ConversationExportLabels>;
  nodes: readonly ConversationExportNode[];
  targetNodeId: string;
}

export interface ConversationMarkdownFile {
  markdown: string;
  nodeIds: readonly string[];
  parentFilePath: string | null;
  parentNodeId: string | null;
  path: string;
}

export interface ConversationTreeMarkdownExport {
  files: readonly ConversationMarkdownFile[];
  readme: string;
  readmePath: "README.md";
}

export interface ConversationTreeMarkdownInput {
  labels?: Partial<ConversationExportLabels>;
  nodes: readonly ConversationExportNode[];
}

interface ValidatedTree {
  childrenByParentId: ReadonlyMap<string, readonly ConversationExportNode[]>;
  nodeById: ReadonlyMap<string, ConversationExportNode>;
  root: ConversationExportNode;
}

function labelsFor(
  labels: Partial<ConversationExportLabels> | undefined,
): ConversationExportLabels {
  return { ...DEFAULT_CONVERSATION_EXPORT_LABELS, ...labels };
}

function requiredText(value: string, name: string, nodeId: string): void {
  if (value.trim() === "") {
    throw new Error(
      `Conversation export Node "${nodeId}" has an empty ${name}.`,
    );
  }
}

function compareNodes(
  left: ConversationExportNode,
  right: ConversationExportNode,
): number {
  if (left.order !== right.order) return left.order - right.order;
  return left.nodeId.localeCompare(right.nodeId);
}

function validateTree(nodes: readonly ConversationExportNode[]): ValidatedTree {
  if (nodes.length === 0) {
    throw new Error("Conversation export requires at least one Node.");
  }

  const nodeById = new Map<string, ConversationExportNode>();
  for (const node of nodes) {
    requiredText(node.nodeId, "nodeId", node.nodeId || "(unknown)");
    requiredText(node.title, "title", node.nodeId);
    if (!Number.isSafeInteger(node.order)) {
      throw new Error(
        `Conversation export Node "${node.nodeId}" has an invalid order.`,
      );
    }
    if (nodeById.has(node.nodeId)) {
      throw new Error(
        `Conversation export contains duplicate Node ID "${node.nodeId}".`,
      );
    }
    nodeById.set(node.nodeId, node);
  }

  const childrenByParentId = new Map<string, ConversationExportNode[]>();
  for (const node of nodes) {
    if (node.parentNodeId === null) continue;
    if (!nodeById.has(node.parentNodeId)) {
      throw new Error(
        `Conversation export Node "${node.nodeId}" has missing parent "${node.parentNodeId}".`,
      );
    }
    const children = childrenByParentId.get(node.parentNodeId) ?? [];
    children.push(node);
    childrenByParentId.set(node.parentNodeId, children);
  }
  for (const children of childrenByParentId.values())
    children.sort(compareNodes);

  const stateByNodeId = new Map<string, "visiting" | "visited">();
  const visit = (node: ConversationExportNode): void => {
    const state = stateByNodeId.get(node.nodeId);
    if (state === "visiting") {
      throw new Error(
        `Conversation export contains a cycle at Node "${node.nodeId}".`,
      );
    }
    if (state === "visited") return;
    stateByNodeId.set(node.nodeId, "visiting");
    for (const child of childrenByParentId.get(node.nodeId) ?? []) visit(child);
    stateByNodeId.set(node.nodeId, "visited");
  };
  for (const node of [...nodes].sort(compareNodes)) visit(node);

  const roots = nodes.filter((node) => node.parentNodeId === null);
  if (roots.length !== 1) {
    throw new Error(
      `Conversation export requires exactly one root Node; found ${roots.length}.`,
    );
  }

  const root = roots[0]!;
  const reachableNodeIds = new Set<string>();
  const collectReachable = (node: ConversationExportNode): void => {
    reachableNodeIds.add(node.nodeId);
    for (const child of childrenByParentId.get(node.nodeId) ?? []) {
      collectReachable(child);
    }
  };
  collectReachable(root);
  const detached = nodes
    .filter((node) => !reachableNodeIds.has(node.nodeId))
    .sort(compareNodes)[0];
  if (detached) {
    throw new Error(
      `Conversation export Node "${detached.nodeId}" is disconnected from root "${root.nodeId}".`,
    );
  }

  return { childrenByParentId, nodeById, root };
}

function markdownSection(
  node: ConversationExportNode,
  index: number,
  labels: ConversationExportLabels,
): string {
  return [
    `## ${index}. ${node.title}`,
    "",
    `<!-- ${labels.node}: ${node.nodeId} -->`,
    "",
    `### ${labels.prompt}`,
    "",
    node.prompt,
    "",
    `### ${labels.response}`,
    "",
    node.response,
  ].join("\n");
}

function markdownForNodes(
  nodes: readonly ConversationExportNode[],
  labels: ConversationExportLabels,
): string {
  return [
    `# ${labels.conversation}`,
    "",
    ...nodes.flatMap((node, index) =>
      index === 0
        ? [markdownSection(node, index + 1, labels)]
        : ["", "---", "", markdownSection(node, index + 1, labels)],
    ),
    "",
  ].join("\n");
}

function lineageTo(
  tree: ValidatedTree,
  targetNodeId: string,
): ConversationExportNode[] {
  const target = tree.nodeById.get(targetNodeId);
  if (!target) {
    throw new Error(
      `Conversation export Node "${targetNodeId}" is unavailable.`,
    );
  }
  const lineage: ConversationExportNode[] = [];
  let current: ConversationExportNode | undefined = target;
  while (current) {
    lineage.push(current);
    current =
      current.parentNodeId === null
        ? undefined
        : tree.nodeById.get(current.parentNodeId);
  }
  return lineage.reverse();
}

export function formatConversationPathMarkdown(
  input: ConversationPathMarkdownInput,
): string {
  const tree = validateTree(input.nodes);
  return markdownForNodes(
    lineageTo(tree, input.targetNodeId),
    labelsFor(input.labels),
  );
}

function maximalSingleChildChain(
  start: ConversationExportNode,
  childrenByParentId: ReadonlyMap<string, readonly ConversationExportNode[]>,
): ConversationExportNode[] {
  const nodes = [start];
  let current = start;
  for (;;) {
    const children = childrenByParentId.get(current.nodeId) ?? [];
    if (children.length !== 1) return nodes;
    current = children[0]!;
    nodes.push(current);
  }
}

function branchFilePath(index: number): string {
  return `branches/${String(index).padStart(3, "0")}.md`;
}

function buildReadme(
  files: readonly ConversationMarkdownFile[],
  labels: ConversationExportLabels,
): string {
  const rows = files.map((file, index) => {
    const parent =
      file.parentFilePath === null
        ? "—"
        : `[${labels.branch} ${
            files.findIndex(
              (candidate) => candidate.path === file.parentFilePath,
            ) + 1
          }](${file.parentFilePath})`;
    const nodes = file.nodeIds.map((nodeId) => `\`${nodeId}\``).join(" → ");
    return `| [${labels.branch} ${index + 1}](${file.path}) | ${parent} | ${file.parentNodeId === null ? "root" : `after \`${file.parentNodeId}\``} | ${nodes} |`;
  });
  return [
    `# ${labels.conversation} export`,
    "",
    "Each conversation Node appears in exactly one branch file. A file contains one maximal continuous single-child chain; a new file begins at every fork child.",
    "",
    "| File | Parent branch | Starts | Nodes |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
  ].join("\n");
}

export function exportConversationTreeMarkdown(
  input: ConversationTreeMarkdownInput,
): ConversationTreeMarkdownExport {
  const tree = validateTree(input.nodes);
  const labels = labelsFor(input.labels);
  const files: ConversationMarkdownFile[] = [];

  const addChain = (
    start: ConversationExportNode,
    parentFilePath: string | null,
    parentNodeId: string | null,
  ): void => {
    const chain = maximalSingleChildChain(start, tree.childrenByParentId);
    const path = branchFilePath(files.length + 1);
    const file: ConversationMarkdownFile = {
      markdown: markdownForNodes(chain, labels),
      nodeIds: chain.map((node) => node.nodeId),
      parentFilePath,
      parentNodeId,
      path,
    };
    files.push(file);
    const terminal = chain.at(-1)!;
    for (const child of tree.childrenByParentId.get(terminal.nodeId) ?? []) {
      addChain(child, path, terminal.nodeId);
    }
  };

  addChain(tree.root, null, null);
  return { files, readme: buildReadme(files, labels), readmePath: "README.md" };
}

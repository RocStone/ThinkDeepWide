// Only user sends create nodes. Selecting history never advances a timeline.
export const parents = {
  root: null,
  a: "root",
  b: "root",
  c: "root",
  a2: "a",
  b2: "b",
  c2: "c",
  notes: "c2",
};
export const discussionIds = ["root", "a", "b", "c", "a2", "b2", "c2"];
export function initialState() {
  return { visible: [], selected: null, parents: { ...parents } };
}
export function nextPreset(state) {
  if (!state.visible.length) return "root";
  const next = discussionIds.find(
    (id) => state.parents[id] === state.selected && !state.visible.includes(id),
  );
  if (next) return next;
  if (
    !state.visible.includes("notes") &&
    discussionIds.every((id) => state.visible.includes(id))
  )
    return "notes";
  return null;
}
export function sendPreset(state) {
  const id = nextPreset(state);
  if (!id) return state;
  return {
    ...state,
    selected: id,
    visible: [...state.visible, id],
    parents: {
      ...state.parents,
      ...(id === "notes" ? { notes: state.selected } : {}),
    },
  };
}
export function selectNode(state, id) {
  return state.visible.includes(id) ? { ...state, selected: id } : state;
}
export function pathTo(id, links = parents) {
  if (!Object.hasOwn(links, id)) return [];
  const path = [];
  while (id) {
    path.unshift(id);
    id = links[id];
  }
  return path;
}
export function returnTarget(state) {
  return (
    [
      ...pathTo(state.selected, state.parents).reverse().slice(1),
      ...state.visible,
    ].find(
      (id) => id !== state.selected && nextPreset({ ...state, selected: id }),
    ) ?? null
  );
}
export function totalUsage(nodes, ids) {
  return ids.reduce(
    (sum, id) => {
      const n = nodes.find((node) => node.id === id);
      if (!n) return sum;
      return {
        cached: sum.cached + n.cached,
        uncached: sum.uncached + n.uncached,
        helper: sum.helper + n.helper,
      };
    },
    { cached: 0, uncached: 0, helper: 0 },
  );
}

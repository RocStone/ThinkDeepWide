export function nodeIdFromTarget(target) {
  const dataset = target?.dataset;
  return dataset?.demoNode || dataset?.node || null;
}

export function createNodeSelectionQueue({ isBusy, isVisible, onSelect }) {
  let pending = null;

  const request = (id) => {
    if (!id || !isVisible(id)) return false;
    if (isBusy()) {
      pending = id;
      return true;
    }
    onSelect(id);
    return true;
  };

  const flush = () => {
    const id = pending;
    pending = null;
    if (!id || !isVisible(id)) return null;
    onSelect(id);
    return id;
  };

  return {
    request,
    flush,
    clear: () => {
      pending = null;
    },
    get pending() {
      return pending;
    },
  };
}

export function bindNodeButton(button, onSelect) {
  button.addEventListener("click", () => {
    onSelect(nodeIdFromTarget(button));
  });
  return button;
}

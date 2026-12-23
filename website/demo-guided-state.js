import {
  initialState,
  nextPreset,
  sendPreset,
  selectNode,
} from "./demo-state.js";

// Completion is driven by deliberate actions, independently of the live clock.
// The same seven conversations are used in both modes; no L4 follow-ups exist.
export const guidedSteps = [
  {
    action: "send",
    id: "root",
    instant: true,
    message: "Send your first question.",
    messageZh: "发出你的第一个问题。",
  },
  {
    action: "send",
    id: "a",
    message: "Send your second question.",
    messageZh: "接着问第二个问题。",
  },
  {
    action: "select",
    id: "root",
    message: "No need to wait for AI. Let’s go back to the root node.",
    messageZh: "不用等 AI 回复，先回到根节点。",
  },
  {
    action: "send",
    id: "b",
    complete: ["a"],
    message: "Now ask another question from the root.",
    messageZh: "回到根节点，再问一个新问题。",
  },
  {
    action: "select",
    id: "a",
    message: "This node became ready while you were thinking. Check it out!",
    messageZh: "你思考的这会儿，这个节点已经回复好了。点开看看吧！",
  },
  {
    action: "send",
    id: "a2",
    complete: ["b"],
    message: "Now send a follow-up question to this node.",
    messageZh: "围绕这个节点，再追问一句。",
  },
  {
    action: "select",
    id: "b",
    message:
      "While you were going deeper, this node became ready. Check it out!",
    messageZh: "你深入思考时，这个节点也回复好了。来看看吧！",
  },
  {
    action: "send",
    id: "b2",
    complete: ["a2"],
    message: "Let’s keep thinking deeply.",
    messageZh: "继续深入思考。",
  },
  {
    action: "select",
    id: "a2",
    complete: ["b2"],
    message: "Your follow-up is ready. Let’s take a look.",
    messageZh: "刚才的追问已经回复好了，来看看吧。",
  },
  {
    action: "select",
    id: "b2",
    message: "No more questions here? Let’s check out another node.",
    messageZh: "这个问题想明白了？去看看另一个节点吧。",
  },
  {
    action: "select",
    id: "root",
    message:
      "Suddenly, you have another question for the root node. No need to scroll all the way back—just click the node.",
    messageZh: "突然，你又想追问最初的问题。不用一路往上翻，直接点根节点就好。",
  },
  {
    action: "send",
    id: "c",
    instant: true,
    message: "Now let’s go deep.",
    messageZh: "现在，深入聊聊这个问题。",
  },
  {
    action: "send",
    id: "c2",
    instant: true,
    message: "Now let’s go deeper.",
    messageZh: "继续往深处追问。",
  },
  {
    action: "continue",
    groups: [
      ["a", "b", "c"],
      ["a2", "b2", "c2"],
    ],
    orientation: "wide",
    message: "This is called going wide: thinking in more dimensions.",
    messageZh: "这就是“广度探索”：从更多维度思考。",
  },
  {
    action: "continue",
    groups: [
      ["root", "a", "a2"],
      ["root", "b", "b2"],
      ["root", "c", "c2"],
    ],
    orientation: "deep",
    message: "This is called going deep: exploring one dimension in depth.",
    messageZh: "这就是“深度探索”：沿一个维度不断深入。",
  },
  {
    action: "send",
    id: "notes",
    message: "Now ask AI to turn your exploration into a document.",
    messageZh: "现在，让 AI 把这次思考整理成一份文档。",
  },
  { action: "aggregate", complete: ["notes"] },
];

export function initialDemoState(mode = "guided") {
  return { ...initialState(), mode, step: 0, responses: {} };
}

export function currentGuideStep(state, language = "en") {
  const step =
    state.mode === "guided" ? (guidedSteps[state.step] ?? null) : null;
  return language === "zh" && step?.messageZh
    ? { ...step, message: step.messageZh }
    : step;
}

export const demoDraft = (state) => {
  if (state.mode !== "guided") return nextPreset(state);
  const step = currentGuideStep(state);
  return step?.action === "send" ? step.id : null;
};

export const responseDone = (state, id) =>
  state.responses[id]?.status === "done";

export function startResponse(state, id, now) {
  return {
    ...state,
    responses: {
      ...state.responses,
      [id]: { status: "working", startedAt: now, completedAt: null },
    },
  };
}

export function completeResponses(state, ids, now) {
  const responses = { ...state.responses };
  for (const id of ids) {
    if (responses[id]?.status === "working")
      responses[id] = { ...responses[id], status: "done", completedAt: now };
  }
  return { ...state, responses };
}

export function sendFreePreset(state, now) {
  const next = sendPreset(state);
  if (next === state) return state;
  const started = startResponse(next, next.selected, now);
  return next.selected === "notes"
    ? started
    : completeResponses(started, [next.selected], now);
}

export function advanceGuide(state, event, now) {
  const step = currentGuideStep(state);
  if (
    !step ||
    event.action !== step.action ||
    (step.id && event.id !== step.id)
  )
    return state;
  let next = state;
  if (step.action === "send") {
    if (nextPreset(state) !== step.id) return state;
    next = startResponse(sendPreset(state), step.id, now);
    if (step.instant) next = completeResponses(next, [step.id], now);
  } else if (step.action === "select") {
    next = selectNode(state, step.id);
    if (next === state) return state;
  }
  next = completeResponses(next, step.complete ?? [], now);
  return { ...next, step: state.step + 1 };
}

export function elapsedLabel(response, now) {
  const seconds = Math.max(
    0,
    Math.floor(((response.completedAt ?? now) - response.startedAt) / 1000),
  );
  const h = Math.floor(seconds / 3600),
    m = Math.floor((seconds % 3600) / 60),
    s = seconds % 60;
  return h ? `${h}h ${m}m ${s}s` : m ? `${m}m ${s}s` : `${s}s`;
}

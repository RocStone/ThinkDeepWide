import { useState } from "react";
import type { ThreadTimelineGoal } from "@bb/domain";
import { StoryCard, StoryRow } from "../../../../.ladle/story-card";
import { ThreadGoalCard } from "./ThreadGoalCard";

export default {
  title: "promptbox/banner/Goal Card",
};

type StageSize = "desktop" | "mobile";

function Stage({
  children,
  size,
}: {
  children: React.ReactNode;
  size: StageSize;
}) {
  return (
    <div
      data-promptbox-shell=""
      className={size === "desktop" ? "min-w-0 flex-1" : "w-[20rem] shrink-0"}
    >
      {children}
    </div>
  );
}

function ResponsiveStage({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex w-full min-w-0 items-start gap-3 overflow-x-auto">
      <Stage size="desktop">{children}</Stage>
      <Stage size="mobile">{children}</Stage>
    </div>
  );
}

const activeGoal: ThreadTimelineGoal = {
  sourceSeq: 42,
  updatedAt: Date.now() - 12_000,
  objective:
    "Ship the prompt context banner cleanup: keep active state segments first, compact metadata into icon-only controls, and preserve quick actions for single-segment states.",
  status: "active",
  tokenBudget: 80_000,
  tokensUsed: 27_450,
  timeUsedSeconds: 1_238,
};

function ControlledGoalCard({
  goal,
  initiallyExpanded = false,
}: {
  goal: ThreadTimelineGoal;
  initiallyExpanded?: boolean;
}) {
  const [expanded, setExpanded] = useState(initiallyExpanded);
  return (
    <ThreadGoalCard
      goal={goal}
      isExpanded={expanded}
      onClearGoal={() => {}}
      onToggle={() => setExpanded((value) => !value)}
    />
  );
}

function FauxComposer() {
  return (
    <div className="rounded-lg border border-border bg-popover p-3">
      <div className="pb-3 text-sm text-subtle-foreground">
        Reply to the agent...
      </div>
      <div className="flex items-center gap-2">
        <span className="rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground">
          gpt-5.5
        </span>
      </div>
    </div>
  );
}

export function Overview() {
  return (
    <StoryCard>
      <StoryRow label="prompt stack" hint="active Goal above the composer">
        <ResponsiveStage>
          <div className="flex flex-col gap-2">
            <ControlledGoalCard goal={activeGoal} />
            <FauxComposer />
          </div>
        </ResponsiveStage>
      </StoryRow>
      <StoryRow
        label="expanded"
        hint="full objective with token budget and elapsed time"
      >
        <ResponsiveStage>
          <ControlledGoalCard goal={activeGoal} initiallyExpanded />
        </ResponsiveStage>
      </StoryRow>
      <StoryRow
        label="editing"
        hint="0.41 Goal card is view and clear only"
      >
        <ResponsiveStage>
          <ControlledGoalCard goal={activeGoal} initiallyExpanded />
        </ResponsiveStage>
      </StoryRow>
    </StoryCard>
  );
}

export function Statuses() {
  const statuses: readonly ThreadTimelineGoal["status"][] = [
    "active",
    "paused",
    "blocked",
    "usageLimited",
    "budgetLimited",
    "complete",
  ];
  return (
    <StoryCard>
      {statuses.map((status) => (
        <StoryRow key={status} label={status} hint="Engine-owned Goal status">
          <ResponsiveStage>
            <ControlledGoalCard goal={{ ...activeGoal, status }} />
          </ResponsiveStage>
        </StoryRow>
      ))}
    </StoryCard>
  );
}

export function Conflict() {
  return (
    <StoryCard>
      <StoryRow label="external update" hint="the local draft remains editable">
        <ResponsiveStage>
          <ThreadGoalCard
            goal={activeGoal}
            isExpanded
            onClearGoal={() => {}}
            onToggle={() => {}}
          />
        </ResponsiveStage>
      </StoryRow>
    </StoryCard>
  );
}

export function Create() {
  return (
    <StoryCard>
      <StoryRow
        label="create"
        hint="temporary card; closing it removes the card"
      >
        <ResponsiveStage>
          <ThreadGoalCard
            goal={null}
            isExpanded={false}
            onClearGoal={() => {}}
            onToggle={() => {}}
          />
        </ResponsiveStage>
      </StoryRow>
    </StoryCard>
  );
}

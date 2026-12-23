import { useNavigate } from "react-router-dom";
import { useAppCommandHandler } from "@/components/commands/AppCommandProvider";

export function BackToAppCommandHandler({
  routePath,
  routeState,
}: {
  routePath: string;
  routeState?: unknown;
}) {
  const navigate = useNavigate();

  useAppCommandHandler("app.back", () => {
    void navigate(routePath, { state: routeState });
    return true;
  });

  return null;
}

import { Link } from "react-router-dom";
import { Icon } from "@bb/shared-ui/icon";
import { cn } from "@bb/shared-ui/lib/utils";
import { SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar.js";
import { useUpdateInventory } from "@/hooks/useUpdateInventory";
import { getSettingsRoutePath } from "@/lib/route-paths";
import { useAppLocale } from "@/lib/app-locale";
import { appSettingsMessage } from "@/lib/app-i18n";

interface SidebarUpdatesBadgeProps {
  className?: string;
  onNavigate?: () => void;
}

export function SidebarUpdatesBadge({
  className,
  onNavigate,
}: SidebarUpdatesBadgeProps) {
  const inventory = useUpdateInventory();
  const locale = useAppLocale();
  if (!inventory.appUpdateAvailable && !inventory.desktopUpdateReady)
    return null;
  const label = appSettingsMessage(
    locale,
    inventory.desktopUpdateReady
      ? "Update ready. Restart to install."
      : "ThinkDeepWide update available",
  );
  return (
    <SidebarMenuItem className="min-w-0">
      <SidebarMenuButton
        asChild
        aria-label={label}
        tooltip={{ children: label, hidden: false, side: "top" }}
        className={cn(className, "text-primary hover:text-primary")}
      >
        <Link
          to={getSettingsRoutePath("updates")}
          onClick={onNavigate}
          data-testid="sidebar-updates-badge-bb"
        >
          <Icon name="Download" />
          <span className="sr-only">{label}</span>
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

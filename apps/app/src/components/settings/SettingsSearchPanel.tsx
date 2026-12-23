import { useMemo, type KeyboardEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAtom } from "jotai";
import { Button } from "@bb/shared-ui/button";
import { Icon } from "@bb/shared-ui/icon";
import { Input } from "@bb/shared-ui/input";
import { cn } from "@bb/shared-ui/lib/utils";
import { COARSE_POINTER_ICON_SIZE_CLASS } from "@bb/shared-ui/coarse-pointer-sizing";
import { useCloseMobileSidebar } from "@/components/ui/sidebar.js";
import { PROJECT_LIST_ACTION_BUTTON_CLASS } from "@/components/sidebar/ProjectList";
import { appSettingsMessage } from "@/lib/app-i18n";
import { useAppLocale } from "@/lib/app-locale";
import {
  collectSettingsSearchEntries,
  searchSettingsEntries,
  settingsSearchQueryAtom,
  type SettingsSearchHit,
} from "./settings-search-catalog";
import type { PluginSettingsEntry } from "./plugin-settings-entries";

interface SettingsSearchPanelProps {
  pluginEntries: readonly PluginSettingsEntry[];
}

function resultIsActive(hit: SettingsSearchHit, href: string): boolean {
  return hit.href === href;
}

function currentSettingsHref(pathname: string, search: string, hash: string): string {
  return `${pathname}${search}${hash}`;
}

export function SettingsSearchPanel({ pluginEntries }: SettingsSearchPanelProps) {
  const locale = useAppLocale();
  const location = useLocation();
  const navigate = useNavigate();
  const closeOnMobile = useCloseMobileSidebar();
  const [query, setQuery] = useAtom(settingsSearchQueryAtom);
  const entries = useMemo(
    () => collectSettingsSearchEntries(pluginEntries),
    [pluginEntries],
  );
  const hits = useMemo(
    () => searchSettingsEntries({ entries, locale, query }),
    [entries, locale, query],
  );
  const currentHref = currentSettingsHref(
    location.pathname,
    location.search,
    location.hash,
  );
  const searching = query.trim().length > 0;
  const searchLabel = appSettingsMessage(locale, "Search settings");

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      setQuery("");
      return;
    }
    if (!searching || hits.length === 0) return;
    if (event.key !== "Enter") return;
    const active =
      hits.find((hit) => resultIsActive(hit, currentHref)) ?? hits[0];
    if (active === undefined) return;
    event.preventDefault();
    closeOnMobile();
    navigate(active.href);
  };

  return (
    <div className="mb-3 space-y-2">
      <div className="flex items-center gap-1">
        <Input
          aria-label={searchLabel}
          className="h-8 min-w-0 flex-1 text-sm"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={searchLabel}
          value={query}
        />
        {searching ? (
          <Button
            aria-label={appSettingsMessage(locale, "Clear search")}
            className="size-8 shrink-0 px-0"
            onClick={() => setQuery("")}
            size="sm"
            type="button"
            variant="ghost"
          >
            <Icon name="X" className={COARSE_POINTER_ICON_SIZE_CLASS} />
          </Button>
        ) : null}
      </div>
      {searching ? (
        hits.length === 0 ? (
          <p className="px-1 py-2 text-xs text-subtle-foreground">
            {appSettingsMessage(locale, "No settings match “{query}”.", {
              query: query.trim(),
            })}
          </p>
        ) : (
          <div className="space-y-0.5">
            {hits.map((hit) => {
              const active = resultIsActive(hit, currentHref);
              return (
                <Button
                  asChild
                  className={cn(
                    PROJECT_LIST_ACTION_BUTTON_CLASS,
                    "h-auto min-h-8 w-full items-start py-1.5",
                    active && "bg-sidebar-accent text-sidebar-foreground",
                  )}
                  key={hit.entry.id}
                  size="sm"
                  variant="ghost"
                >
                  <Link
                    aria-current={active ? "page" : undefined}
                    onClick={closeOnMobile}
                    to={hit.href}
                  >
                    <span className="flex min-w-0 flex-1 flex-col text-left">
                      <span className="min-w-0 truncate">{hit.title}</span>
                      <span className="truncate text-2xs text-subtle-foreground">
                        {hit.entry.surface === "unsupported-bb"
                          ? `${appSettingsMessage(locale, "Unsupported bb features")} · ${hit.pathLabel}`
                          : hit.pathLabel}
                      </span>
                    </span>
                  </Link>
                </Button>
              );
            })}
          </div>
        )
      ) : null}
    </div>
  );
}

export function settingsSearchIsActive(query: string): boolean {
  return query.trim().length > 0;
}

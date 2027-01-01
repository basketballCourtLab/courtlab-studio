import React, { useSyncExternalStore } from "react";
import { ArrowLeft, LogOut, Moon, Sun } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Text } from "@astryxdesign/core/Text";
import { TopNav } from "@astryxdesign/core/TopNav";
import { Logo } from "./Court";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { useT } from "../i18n";
import { currentTheme, setTheme, subscribeTheme } from "../lib/theme";
import { navigate, withBasePath } from "../lib/router";
import { useMedia } from "../lib/useMedia";
import type { User } from "../types/api";

export interface HeaderAction {
  label: string;
  /** App path without the base path, such as `/play/demo-1`. */
  href: string;
  /** Replaces the default, which is to navigate to `href`. */
  onClick?: () => void;
}

export interface AppHeaderProps {
  user: User | null;
  backToJobs?: boolean;
  /** Needed only while a user is signed in. */
  onLogout?: () => void;
  onLoginClick?: () => void;
  title?: string;
  /** Link to the other product mode: detailed analysis or the game. */
  secondaryAction?: HeaderAction;
}

/** Goes into the `topNav` slot of an AppShell, which makes it sticky. */
export const AppHeader: React.FC<AppHeaderProps> = ({
  user,
  backToJobs = false,
  onLogout,
  onLoginClick,
  title,
  secondaryAction,
}) => {
  const t = useT();
  const isCompact = useMedia("(max-width: 639px)");
  const theme = useSyncExternalStore(subscribeTheme, currentTheme);
  const nextTheme = theme === "dark" ? "light" : "dark";

  return (
    <TopNav
      label={t.header.navLabel}
      className="mx-auto w-full max-w-7xl"
      heading={
        <HStack gap={3} vAlign="center">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigate("/");
            }}
            className="flex-none text-ink no-underline max-[399px]:[&_.wordmark]:hidden"
            aria-label={t.header.homeAria}
          >
            <Logo size={24} />
          </a>
          {backToJobs &&
            (isCompact ? (
              <IconButton
                label={t.header.jobs}
                tooltip={t.header.jobs}
                variant="ghost"
                icon={<Icon icon={ArrowLeft} />}
                onClick={() => navigate("/")}
              />
            ) : (
              <Button
                label={t.header.jobs}
                variant="ghost"
                icon={<Icon icon={ArrowLeft} />}
                onClick={() => navigate("/")}
              />
            ))}
          {title && (
            <Text className="max-sm:hidden" weight="semibold" maxLines={1}>
              {title}
            </Text>
          )}
        </HStack>
      }
      endContent={
        <HStack gap={2} vAlign="center">
          {secondaryAction && (
            <Button
              label={secondaryAction.label}
              variant="ghost"
              // On the narrowest phones a long label takes two lines, so the header keeps one row.
              className="max-sm:px-2 max-sm:text-xs max-[399px]:max-w-20 max-[399px]:text-center max-[399px]:leading-tight max-[399px]:[&_*]:whitespace-normal"
              href={withBasePath(secondaryAction.href)}
              onClick={(e) => {
                // Modified clicks open a new tab or window, as on any link.
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                if (secondaryAction.onClick) secondaryAction.onClick();
                else navigate(secondaryAction.href);
              }}
            />
          )}
          <LanguageSwitcher />
          <IconButton
            label={nextTheme === "dark" ? t.header.toDark : t.header.toLight}
            tooltip={nextTheme === "dark" ? t.header.darkMode : t.header.lightMode}
            variant="ghost"
            icon={<Icon icon={theme === "dark" ? Sun : Moon} />}
            onClick={() => setTheme(nextTheme)}
          />
          {!user && onLoginClick && (
            <Button label={t.header.login} variant="primary" onClick={onLoginClick} />
          )}
          {user && (
            <>
              <Text className="max-sm:hidden" color="secondary">
                {user.name || user.email}
              </Text>
              <IconButton
                label={t.header.logout}
                tooltip={t.header.logout}
                variant="ghost"
                icon={<Icon icon={LogOut} />}
                onClick={onLogout}
              />
            </>
          )}
        </HStack>
      }
    />
  );
};

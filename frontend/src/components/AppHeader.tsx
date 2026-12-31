import React, { useSyncExternalStore } from "react";
import { ArrowLeft, LogOut, Moon, Sun } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Text } from "@astryxdesign/core/Text";
import { TopNav } from "@astryxdesign/core/TopNav";
import { Logo } from "./Court";
import { currentTheme, setTheme, subscribeTheme } from "../lib/theme";
import { navigate } from "../lib/router";
import type { User } from "../types/api";

export interface AppHeaderProps {
  user: User | null;
  backToJobs?: boolean;
  /** Needed only while a user is signed in. */
  onLogout?: () => void;
  onLoginClick?: () => void;
  title?: string;
}

/** Goes into the `topNav` slot of an AppShell, which makes it sticky. */
export const AppHeader: React.FC<AppHeaderProps> = ({
  user,
  backToJobs = false,
  onLogout,
  onLoginClick,
  title,
}) => {
  const theme = useSyncExternalStore(subscribeTheme, currentTheme);
  const nextTheme = theme === "dark" ? "light" : "dark";

  return (
    <TopNav
      label="주 메뉴"
      className="mx-auto w-full max-w-7xl"
      heading={
        <HStack gap={3} vAlign="center">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigate("/");
            }}
            className="flex-none text-ink no-underline"
            aria-label="CourtLab 홈으로 이동"
          >
            <Logo size={24} />
          </a>
          {backToJobs && (
            <Button
              label="작업 목록"
              variant="ghost"
              icon={<Icon icon={ArrowLeft} />}
              onClick={() => navigate("/")}
            />
          )}
          {title && (
            <Text className="max-sm:hidden" weight="semibold" maxLines={1}>
              {title}
            </Text>
          )}
        </HStack>
      }
      endContent={
        <HStack gap={2} vAlign="center">
          <IconButton
            label={nextTheme === "dark" ? "다크 모드로 전환" : "라이트 모드로 전환"}
            tooltip={nextTheme === "dark" ? "다크 모드" : "라이트 모드"}
            variant="ghost"
            icon={<Icon icon={theme === "dark" ? Sun : Moon} />}
            onClick={() => setTheme(nextTheme)}
          />
          {!user && onLoginClick && (
            <Button label="코치 로그인" variant="primary" onClick={onLoginClick} />
          )}
          {user && (
            <>
              <Text className="max-sm:hidden" color="secondary">
                {user.name || user.email}
              </Text>
              <IconButton
                label="로그아웃"
                tooltip="로그아웃"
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

import React, { useState } from "react";
import { ArrowLeft, LogOut, Moon, Sun } from "lucide-react";
import { Logo } from "./Court";
import { currentTheme, setTheme, type Theme } from "../lib/theme";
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

export const AppHeader: React.FC<AppHeaderProps> = ({
  user,
  backToJobs = false,
  onLogout,
  onLoginClick,
  title,
}) => {
  const [theme, setThemeState] = useState<Theme>(() => currentTheme());

  const handleToggleTheme = () => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    setTheme(next);
    setThemeState(next);
  };

  return (
    <header className="sticky top-0 z-30 border-b border-rule bg-surface">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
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

          <span
            className={`hidden flex-none rounded border border-rule bg-ground px-2 py-0.5 text-xs font-medium text-muted ${
              backToJobs ? "lg:inline-block" : "sm:inline-block"
            }`}
          >
            WM-09 프로토타입
          </span>

          {backToJobs && (
            <>
              <span className="text-rule" aria-hidden="true">
                /
              </span>
              <button
                type="button"
                onClick={() => navigate("/")}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded px-2 text-sm font-medium text-muted hover:bg-selected hover:text-ink"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>작업 목록</span>
              </button>
            </>
          )}

          {title && (
            <>
              <span className="hidden text-rule sm:inline" aria-hidden="true">
                /
              </span>
              <span
                className="hidden truncate text-sm font-semibold text-ink sm:inline"
                title={title}
              >
                {title}
              </span>
            </>
          )}
        </div>

        <div className="flex flex-none items-center gap-2">
          <button
            type="button"
            onClick={handleToggleTheme}
            className="btn !min-h-[36px] !px-2.5 text-sm"
            aria-label={theme === "dark" ? "라이트 모드로 전환" : "다크 모드로 전환"}
            title={theme === "dark" ? "라이트 모드" : "다크 모드"}
          >
            {theme === "dark" ? (
              <Sun className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Moon className="h-4 w-4" aria-hidden="true" />
            )}
          </button>

          {!user && onLoginClick && (
            <button
              type="button"
              onClick={onLoginClick}
              className="btn btn-primary !min-h-[36px] !px-3 text-sm"
            >
              코치 로그인
            </button>
          )}

          {user && (
            <>
              <span className="hidden rounded border border-rule bg-ground px-2.5 py-1 text-xs font-medium text-ink sm:inline-block">
                {user.name || user.email}
              </span>
              <button
                type="button"
                onClick={onLogout}
                className="btn !min-h-[36px] !px-3 text-sm"
                aria-label="로그아웃"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">로그아웃</span>
              </button>
            </>
          )}
        </div>
      </div>
    </header>
  );
};

import React, { useRef, useState } from "react";
import { AlertCircle, Loader2, LogIn } from "lucide-react";
import { api, ApiClientError } from "../api/client";
import type { User } from "../types/api";

export interface LoginCardProps {
  onLoggedIn: (user: User) => void;
  /** Show that login continues to the analysis job the visitor asked for. */
  returnToNotice?: boolean;
}

const DEMO_ACCOUNTS = [
  { email: "coach@courtlab.local", password: "courtlab-demo", label: "김코치 · A팀" },
  { email: "coach-b@courtlab.local", password: "courtlab-demo", label: "박코치 · B팀" },
];

/** Card contents only: the page supplies the surrounding `<section aria-labelledby="login-title">`. */
export const LoginCard: React.FC<LoginCardProps> = ({ onLoggedIn, returnToNotice = false }) => {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submitRef = useRef<HTMLButtonElement | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError("이메일과 비밀번호를 모두 입력해 주세요.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const user = await api.login({ email: trimmedEmail, password });
      onLoggedIn(user);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message || "이메일 또는 비밀번호가 올바르지 않습니다.");
      } else {
        setError("네트워크 오류로 로그인하지 못했습니다. 잠시 후 다시 시도해 주세요.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const fillDemo = (demoEmail: string, demoPassword: string) => {
    setEmail(demoEmail);
    setPassword(demoPassword);
    setError(null);
    submitRef.current?.focus();
  };

  return (
    <>
      <h2 id="login-title" className="subheading text-base text-ink">
        코치 로그인
      </h2>
      <p className="mt-1 text-xs text-muted">
        로그인하면 내 팀 경기 영상(.mp4)을 업로드하고 시점 메모를 영구 저장할 수 있습니다.
      </p>
      {returnToNotice && (
        <p
          role="status"
          className="mt-3 rounded border border-rule bg-selected px-3 py-2 text-xs text-ink"
        >
          로그인하면 요청한 분석 작업으로 이동합니다.
        </p>
      )}

      <form onSubmit={handleSubmit} className="mt-4 space-y-3">
        <div>
          <label htmlFor="login-email" className="mb-1.5 block text-xs font-semibold text-ink">
            이메일
          </label>
          <input
            id="login-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={submitting}
            placeholder="coach@courtlab.local"
            className="field"
          />
        </div>

        <div>
          <label htmlFor="login-password" className="mb-1.5 block text-xs font-semibold text-ink">
            비밀번호
          </label>
          <input
            id="login-password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={submitting}
            placeholder="비밀번호 입력"
            className="field"
          />
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 flex-none" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <button
          ref={submitRef}
          type="submit"
          disabled={submitting}
          className="btn btn-primary w-full"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>로그인 중…</span>
            </>
          ) : (
            <>
              <LogIn className="h-4 w-4" aria-hidden="true" />
              <span>로그인</span>
            </>
          )}
        </button>
      </form>

      <div className="mt-4 border-t border-rule pt-3">
        <p className="mb-2 text-xs font-medium text-muted">데모 계정 자동 입력</p>
        <div className="grid grid-cols-2 gap-2">
          {DEMO_ACCOUNTS.map((acc) => (
            <button
              key={acc.email}
              type="button"
              title={acc.email}
              aria-label={`${acc.label} 계정 자동 입력`}
              onClick={() => fillDemo(acc.email, acc.password)}
              disabled={submitting}
              className="btn !min-h-[40px] !px-2 text-xs"
            >
              {acc.label}
            </button>
          ))}
        </div>
      </div>
    </>
  );
};

import React, { useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Layout, LayoutContent } from "@astryxdesign/core/Layout";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import { api, ApiClientError } from "../api/client";
import type { User } from "../types/api";

export interface LoginCardProps {
  onLoggedIn: (user: User) => void;
  /** Show that login continues to the analysis job the visitor asked for. */
  returnToNotice?: boolean;
  /** Continue without an account. The button is hidden when omitted. */
  onSkip?: () => void;
}

export const LOGIN_TITLE = "코치 로그인";
export const LOGIN_SUBTITLE = "내 팀 경기 영상을 올리고 시점 메모를 저장할 수 있습니다.";

/** The form only: the page or dialog around it supplies the heading. */
export const LoginCard: React.FC<LoginCardProps> = ({
  onLoggedIn,
  returnToNotice = false,
  onSkip,
}) => {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  return (
    <form onSubmit={handleSubmit} noValidate>
      <VStack gap={4}>
        {returnToNotice && (
          <Banner status="info" title="로그인하면 요청한 분석 작업으로 이동합니다." />
        )}
        <TextInput
          label="이메일"
          type="email"
          autoComplete="email"
          size="lg"
          value={email}
          onChange={setEmail}
          isDisabled={submitting}
          hasAutoFocus
        />
        <TextInput
          label="비밀번호"
          type="password"
          autoComplete="current-password"
          size="lg"
          value={password}
          onChange={setPassword}
          isDisabled={submitting}
        />
        {error && (
          <div role="alert">
            <Banner status="error" title={error} />
          </div>
        )}
        <VStack gap={2}>
          <Button
            label="로그인"
            type="submit"
            variant="primary"
            size="lg"
            width="100%"
            isLoading={submitting}
          />
          {onSkip && (
            <Button
              label="로그인 없이 시작하기"
              variant="ghost"
              size="lg"
              width="100%"
              onClick={onSkip}
              isDisabled={submitting}
            />
          )}
        </VStack>
      </VStack>
    </form>
  );
};

export const LoginDialog: React.FC<
  Omit<LoginCardProps, "onSkip"> & { isOpen: boolean; onClose: () => void }
> = ({ isOpen, onClose, ...card }) => (
  <Dialog isOpen={isOpen} onOpenChange={(open) => !open && onClose()} purpose="form" width={420}>
    <Layout
      height="auto"
      header={
        <DialogHeader title={LOGIN_TITLE} subtitle={LOGIN_SUBTITLE} onOpenChange={onClose} />
      }
      content={
        <LayoutContent>
          <LoginCard {...card} onSkip={onClose} />
        </LayoutContent>
      }
    />
  </Dialog>
);

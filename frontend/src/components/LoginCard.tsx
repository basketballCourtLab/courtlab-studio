import React, { useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Heading } from "@astryxdesign/core/Heading";
import { Layout, LayoutContent } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import { api, ApiClientError } from "../api/client";
import { useLocale, useT } from "../i18n";
import { errorText } from "../lib/serverCopy";
import type { User } from "../types/api";

export interface LoginCardProps {
  onLoggedIn: (user: User) => void;
  /** Show that login continues to the analysis job the visitor asked for. */
  returnToNotice?: boolean;
  /** Continue without an account. The button is hidden when omitted. */
  onSkip?: () => void;
}

/** Kept as data and translated at render, so a visible error follows a language switch. */
type LoginError =
  | { kind: "missing" }
  | { kind: "api"; code: string; message: string }
  | { kind: "network" };

/** The form only: the page or dialog around it supplies the heading. */
export const LoginCard: React.FC<LoginCardProps> = ({
  onLoggedIn,
  returnToNotice = false,
  onSkip,
}) => {
  const t = useT();
  const locale = useLocale();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<LoginError | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError({ kind: "missing" });
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const user = await api.login({ email: trimmedEmail, password });
      onLoggedIn(user);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError({ kind: "api", code: err.code, message: err.message });
      } else {
        setError({ kind: "network" });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const describeError = (err: LoginError): string => {
    if (err.kind === "missing") return t.auth.missingFields;
    if (err.kind === "network") return t.auth.networkError;
    return err.message ? errorText(err.code, err.message, locale) : t.auth.invalidCredentials;
  };

  return (
    <form onSubmit={handleSubmit} noValidate>
      <VStack gap={4}>
        {returnToNotice && (
          <Banner status="info" title={t.auth.returnNotice} />
        )}
        <TextInput
          label={t.auth.emailLabel}
          type="email"
          autoComplete="email"
          size="lg"
          value={email}
          onChange={setEmail}
          isDisabled={submitting}
          hasAutoFocus
        />
        <TextInput
          label={t.auth.passwordLabel}
          type="password"
          autoComplete="current-password"
          size="lg"
          value={password}
          onChange={setPassword}
          isDisabled={submitting}
        />
        {error && (
          <div role="alert">
            <Banner status="error" title={describeError(error)} />
          </div>
        )}
        <VStack gap={2}>
          <Button
            label={t.auth.submit}
            type="submit"
            variant="primary"
            size="lg"
            width="100%"
            isLoading={submitting}
          />
          {onSkip && (
            <Button
              label={t.auth.continueGuest}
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
> = ({ isOpen, onClose, ...card }) => {
  const t = useT();
  return (
    <Dialog isOpen={isOpen} onOpenChange={(open) => !open && onClose()} purpose="form" width={420}>
      <Layout
        height="auto"
        header={
          <DialogHeader title={t.auth.title} subtitle={t.auth.subtitle} onOpenChange={onClose} />
        }
        content={
          <LayoutContent>
            <LoginCard {...card} onSkip={onClose} />
          </LayoutContent>
        }
      />
    </Dialog>
  );
};

/** Beside the demo on wide screens: the login form, or what a visitor has without an account. */
export const LoginPanel: React.FC<
  Omit<LoginCardProps, "onSkip"> & { showLogin: boolean; onShowLogin: (show: boolean) => void }
> = ({ showLogin, onShowLogin, ...card }) => {
  const t = useT();
  return (
    <Card padding={4}>
      <VStack gap={4}>
        <SegmentedControl
          label={t.auth.modeSwitchAria}
          value={showLogin ? "login" : "guest"}
          onChange={(view) => onShowLogin(view === "login")}
          layout="fill"
        >
          <SegmentedControlItem value="login" label={t.auth.tabLogin} />
          <SegmentedControlItem value="guest" label={t.auth.tabGuest} />
        </SegmentedControl>
        {showLogin ? (
          <>
            <VStack gap={1}>
              <Heading level={2}>{t.auth.title}</Heading>
              <Text color="secondary">{t.auth.subtitle}</Text>
            </VStack>
            <LoginCard {...card} onSkip={() => onShowLogin(false)} />
          </>
        ) : (
          <>
            <VStack gap={1}>
              <Heading level={2}>{t.auth.guestTitle}</Heading>
              <Text color="secondary">{t.auth.guestSubtitle}</Text>
            </VStack>
            <List density="compact" edge="flush" header={<Text type="supporting">{t.auth.canDoNowHeader}</Text>}>
              <ListItem label={t.auth.canDoWatch} />
              <ListItem label={t.auth.canDoWhatIf} />
            </List>
            <List density="compact" edge="flush" header={<Text type="supporting">{t.auth.loginAddsHeader}</Text>}>
              <ListItem label={t.auth.loginAddsUpload} />
              <ListItem label={t.auth.loginAddsNotes} />
            </List>
          </>
        )}
      </VStack>
    </Card>
  );
};

"use client";

import { useState, type FormEvent, type ReactNode } from "react";

import { SetupPasswordFields } from "@/components/setup/setup-password-fields";
import { validateNewPasswordPair } from "@/lib/polis-config-auth-constants";

export function SetupPasswordForm(props: {
  id?: string;
  className?: string;
  username: string;
  saving: boolean;
  blocked?: boolean;
  error: string | null;
  onConfirm: (password: string, passwordConfirm: string) => void;
  header?: ReactNode;
  actions?: ReactNode;
}) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const displayError = localError ?? props.error;

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (props.saving || props.blocked) return;
    const form = new FormData(e.currentTarget);
    const filledPassword = String(form.get("new-password") ?? password);
    const filledConfirm = String(form.get("confirm-password") ?? confirm);
    setPassword(filledPassword);
    setConfirm(filledConfirm);
    const validated = validateNewPasswordPair(filledPassword, filledConfirm);
    if (!validated.ok) {
      setLocalError(validated.error);
      return;
    }
    setLocalError(null);
    props.onConfirm(validated.password, validated.password);
  }

  return (
    <form className={props.className} id={props.id} onSubmit={handleSubmit}>
      {props.header}
      <SetupPasswordFields
        confirm={confirm}
        disabled={props.saving}
        onConfirmChange={setConfirm}
        onPasswordChange={setPassword}
        password={password}
        username={props.username}
      />
      {displayError ? (
        <p className="mt-3 text-sm text-amber-200" role="alert">
          {displayError}
        </p>
      ) : null}
      {props.actions}
    </form>
  );
}

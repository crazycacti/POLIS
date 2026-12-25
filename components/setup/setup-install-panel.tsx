"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { SetupPasswordForm } from "@/components/setup/setup-password-form";
import { CopyRow, SetupSegmented } from "@/components/setup/setup-ui";
import { addonDeepLink, addonWebInstallUrl } from "@/lib/polis-install-urls";

export type InstallTarget = "addon" | "aiometadata";

export const CREATE_PROFILE_FORM_ID = "polis-create-profile";

const TARGETS: { value: InstallTarget; label: string }[] = [
  { value: "addon", label: "As an addon" },
  { value: "aiometadata", label: "In AIOMetadata" },
];

type ConfirmStep = "idle" | "confirm" | "working";

export function SetupInstallPanel(props: {
  target: InstallTarget;
  onTargetChange: (target: InstallTarget) => void;
  installUrl: string | null;
  justCreated: boolean;
  onCreatedSeen: () => void;
  isNew: boolean;
  keysPanel: ReactNode;
  posterPattern: string | null;
  landscapePattern: string | null;
  username: string;
  saving: boolean;
  createBlocked: boolean;
  createError: string | null;
  onCreate: (password: string, passwordConfirm: string) => void;
  onNewInstallUrl?: () => Promise<string | null>;
  newUrlBlockedReason: string | null;
  onDeleteProfile?: () => Promise<string | null>;
  onSetPasswordToDelete?: () => void;
}) {
  const showProfile = props.target === "addon";
  return (
    <div className="max-w-2xl">
      <div className="mb-8">
        <SetupSegmented label="Where you use POLIS" onChange={props.onTargetChange} options={TARGETS} value={props.target} />
      </div>

      {showProfile && props.installUrl ? (
        <InstallLinks installUrl={props.installUrl} justCreated={props.justCreated} onCreatedSeen={props.onCreatedSeen} />
      ) : null}

      <div hidden={!showProfile}>
        {props.keysPanel}
        {props.isNew ? (
          <section aria-labelledby="profile-password-heading" className="mb-10">
            <h2 className="mb-4 text-lg font-semibold text-white" id="profile-password-heading">
              Profile password
            </h2>
            <SetupPasswordForm
              blocked={props.createBlocked}
              error={props.createError}
              id={CREATE_PROFILE_FORM_ID}
              onConfirm={props.onCreate}
              saving={props.saving}
              username={props.username}
            />
          </section>
        ) : null}
      </div>

      {showProfile && props.installUrl ? (
        <ManageProfile
          onDeleteProfile={props.onDeleteProfile}
          newUrlBlockedReason={props.newUrlBlockedReason}
          onNewInstallUrl={props.onNewInstallUrl}
          onSetPasswordToDelete={props.onSetPasswordToDelete}
        />
      ) : null}

      {showProfile ? null : (
        <section aria-labelledby="aiometadata-heading">
          <h2 className="mb-4 text-lg font-semibold text-white" id="aiometadata-heading">
            AIOMetadata
          </h2>
          {props.posterPattern ? (
            <div className="space-y-5">
              <CopyRow label="Poster URL Pattern" value={props.posterPattern} />
              {props.landscapePattern ? (
                <CopyRow label="Landscape URL Pattern" value={props.landscapePattern} />
              ) : null}
              <p className="text-sm text-zinc-400">
                In AIOMetadata, paste these under Art Providers. They use the keys you set there.
              </p>
            </div>
          ) : (
            <p className="text-sm text-zinc-400">Set POLIS_PUBLIC_URL first.</p>
          )}
        </section>
      )}
    </div>
  );
}

function InstallLinks(props: { installUrl: string; justCreated: boolean; onCreatedSeen: () => void }) {
  const { justCreated, onCreatedSeen } = props;
  const [celebrate, setCelebrate] = useState(justCreated);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const deepLink = addonDeepLink(props.installUrl);

  useEffect(() => {
    if (!justCreated) return;
    setCelebrate(true);
    window.scrollTo({ top: 0 });
    headingRef.current?.focus({ preventScroll: true });
    onCreatedSeen();
  }, [justCreated, onCreatedSeen]);

  return (
    <section aria-labelledby="install-heading" className="mb-12">
      <h2 className="mb-4 text-lg font-semibold text-white outline-none" id="install-heading" ref={headingRef} tabIndex={-1}>
        {celebrate ? "Your profile is ready" : "Install"}
      </h2>
      <div className="mb-5 flex flex-wrap gap-2">
        {deepLink ? (
          <a className="polis-btn pointer-coarse:min-h-11" href={deepLink}>
            Install in Stremio
          </a>
        ) : null}
        <a
          className={`pointer-coarse:min-h-11 ${deepLink ? "polis-btn-secondary" : "polis-btn"}`}
          href={addonWebInstallUrl(props.installUrl)}
          rel="noopener noreferrer"
          target="_blank"
        >
          Open in Stremio Web
        </a>
      </div>
      <CopyRow label="Install URL" value={props.installUrl} />
      <p className="mt-4 text-sm text-zinc-400">For Aurora, copy the install URL and paste it under Addons.</p>
    </section>
  );
}

function ManageProfile(props: {
  newUrlBlockedReason: string | null;
  onNewInstallUrl?: () => Promise<string | null>;
  onDeleteProfile?: () => Promise<string | null>;
  onSetPasswordToDelete?: () => void;
}) {
  const [rotateStep, setRotateStep] = useState<ConfirmStep>("idle");
  const [rotateError, setRotateError] = useState<string | null>(null);
  const [deleteStep, setDeleteStep] = useState<ConfirmStep>("idle");
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const setPasswordFirst = !props.onDeleteProfile && props.onSetPasswordToDelete;

  async function confirmRotate() {
    if (!props.onNewInstallUrl) return;
    setRotateStep("working");
    setRotateError(await props.onNewInstallUrl());
    setRotateStep("idle");
  }

  async function confirmDelete() {
    if (setPasswordFirst) {
      props.onSetPasswordToDelete?.();
      return;
    }
    if (!props.onDeleteProfile) return;
    setDeleteStep("working");
    const error = await props.onDeleteProfile();
    setDeleteError(error);
    if (error) setDeleteStep("idle");
  }

  return (
    <section aria-labelledby="manage-heading" className="mb-10">
      <h2 className="text-lg font-semibold text-white" id="manage-heading">
        Profile
      </h2>
      <ul>
        <ManageRow
          confirmLabel={rotateStep === "working" ? "Making URL" : "Make new URL"}
          disabledReason={props.newUrlBlockedReason}
          error={rotateError}
          label="New install URL"
          onConfirm={() => void confirmRotate()}
          setStep={setRotateStep}
          step={rotateStep === "confirm" && props.newUrlBlockedReason ? "idle" : rotateStep}
          warning="The current URL stops working. Reinstall POLIS on each device."
        />
        <ManageRow
          confirmLabel={setPasswordFirst ? "Set password" : deleteStep === "working" ? "Deleting" : "Delete"}
          danger={!setPasswordFirst}
          disabledReason={null}
          error={deleteError}
          label="Delete profile"
          onConfirm={() => void confirmDelete()}
          setStep={setDeleteStep}
          step={deleteStep}
          warning={
            setPasswordFirst
              ? "Set a password before deleting this profile."
              : "This deletes the profile and its saved keys. The install URL stops working."
          }
        />
      </ul>
    </section>
  );
}

function ManageRow(props: {
  label: string;
  warning: string;
  confirmLabel: string;
  danger?: boolean;
  disabledReason: string | null;
  step: ConfirmStep;
  setStep: (step: ConfirmStep) => void;
  onConfirm: () => void;
  error: string | null;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirming = props.step !== "idle";
  const wasConfirming = useRef(false);

  useEffect(() => {
    if (confirming === wasConfirming.current) return;
    wasConfirming.current = confirming;
    (confirming ? cancelRef : triggerRef).current?.focus();
  }, [confirming]);

  return (
    <li className="py-3">
      {confirming ? (
        <div aria-label={props.label} className="flex flex-wrap items-center justify-between gap-3" role="group">
          <p className="min-w-0 flex-1 basis-64 text-sm text-amber-200">{props.warning}</p>
          <div className="flex gap-2">
            <button
              className="polis-btn-secondary pointer-coarse:min-h-11"
              disabled={props.step === "working"}
              onClick={() => props.setStep("idle")}
              ref={cancelRef}
              type="button"
            >
              Cancel
            </button>
            <button
              className={`pointer-coarse:min-h-11 ${props.danger ? "polis-btn-danger" : "polis-btn"}`}
              disabled={props.step === "working"}
              onClick={props.onConfirm}
              type="button"
            >
              {props.confirmLabel}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-4">
          <button
            className={`polis-focus min-h-10 rounded-md text-left text-sm disabled:cursor-not-allowed disabled:text-zinc-500 pointer-coarse:min-h-11 ${
              props.danger ? "text-red-300 hover:text-red-200" : "text-zinc-200 hover:text-white"
            }`}
            disabled={props.disabledReason != null}
            onClick={() => props.setStep("confirm")}
            ref={triggerRef}
            type="button"
          >
            {props.label}
          </button>
          {props.disabledReason ? <span className="text-sm text-zinc-400">{props.disabledReason}</span> : null}
        </div>
      )}
      {props.error ? (
        <p className="mt-2 text-sm text-amber-200" role="alert">
          {props.error}
        </p>
      ) : null}
    </li>
  );
}

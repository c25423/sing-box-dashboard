import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ExternalLink, Loader2, QrCode } from "lucide-react";

import { formatRelativeTime, isHttpUrl } from "@/api/format";
import { useApi, useIsMobile, useNow } from "@/app/context";
import { showError } from "@/app/errorStore";
import { useTick } from "@/app/hooks";
import { useI18n } from "@/app/i18n";
import { CopyButton } from "@/components/shared/CopyButton";
import {
  DetailFieldSection,
  DetailSection,
  type DetailField,
} from "@/components/shared/DetailDialog";
import { QRCode } from "@/components/shared/QRCode";
import { SecretInput } from "@/components/shared/SecretInput";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isCoarsePointer } from "@/components/ui/modalFocus";
import type { OpenVPNChallenge, OpenVPNEndpointStatus } from "@/gen/daemon/started_service_pb";
import { cn } from "@/lib/utils";
import {
  TunnelErrorAlert,
  TunnelStatusFallbackSection,
  buildTunnelAddressFields,
} from "./tunnelEndpointShared";

export function OpenVPNDetailBody({
  active,
  endpoint,
}: {
  active: boolean;
  endpoint: OpenVPNEndpointStatus;
}) {
  const { t, language } = useI18n();
  const now = useNow(30_000);
  const info = endpoint.state === "connected" ? endpoint.tunnelInfo : undefined;
  const challenge = endpoint.state === "auth-pending" ? endpoint.challenge : undefined;
  const showAuth =
    challenge !== undefined &&
    (challenge.kind === "open-url" ||
      challenge.kind === "credentials" ||
      challenge.kind === "secret");

  const connectionFields: DetailField[] = info
    ? (
        [
          { id: "endpoint", label: t("Endpoint"), value: endpoint.endpointTag, dir: "auto" },
          { id: "server", label: t("Server"), value: info.server, copyable: true, dir: "ltr" },
          { id: "network", label: t("Network"), value: info.network, dir: "ltr" },
          { id: "cipher", label: t("Cipher"), value: info.cipher, dir: "ltr" },
          { id: "mtu", label: t("MTU"), value: info.mtu > 0 ? String(info.mtu) : "", dir: "ltr" },
          {
            id: "connected",
            label: t("Connected"),
            value:
              info.connectedSince > 0n
                ? formatRelativeTime(Number(info.connectedSince) * 1000, now, language)
                : "",
            dir: "auto",
          },
        ] satisfies DetailField[]
      ).filter((field) => field.value !== "")
    : [];

  const addressFields = info ? buildTunnelAddressFields(info, t) : [];

  return (
    <div className="flex flex-col gap-5">
      {endpoint.error !== "" && <TunnelErrorAlert message={endpoint.error} />}

      <DetailFieldSection title={t("Connection")} fields={connectionFields} />
      <DetailFieldSection title={t("Addresses")} fields={addressFields} />

      {showAuth && (
        <DetailSection
          title={t("Authentication")}
          surfaceClassName="divide-y-0 flex flex-col gap-4 p-4"
        >
          {challenge.kind === "open-url" ? (
            <AuthURLActions
              key={`${endpoint.endpointTag}:${challenge.id}`}
              active={active}
              endpointTag={endpoint.endpointTag}
              challenge={challenge}
            />
          ) : (
            <ChallengeForm
              key={`${endpoint.endpointTag}:${challenge.id}`}
              active={active}
              endpointTag={endpoint.endpointTag}
              challenge={challenge}
            />
          )}
        </DetailSection>
      )}

      {connectionFields.length === 0 && addressFields.length === 0 && !showAuth && (
        <TunnelStatusFallbackSection
          endpointTag={endpoint.endpointTag}
          state={endpoint.state}
          stateText={endpoint.stateText}
        />
      )}
    </div>
  );
}

function AuthURLActions({
  active,
  endpointTag,
  challenge,
}: {
  active: boolean;
  endpointTag: string;
  challenge: OpenVPNChallenge;
}) {
  const api = useApi();
  const { t } = useI18n();
  const [qrOpen, setQROpen] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const disposed = useRef(false);
  const prevActiveRef = useRef(active);

  useEffect(() => {
    disposed.current = false;
    return () => {
      disposed.current = true;
    };
  }, []);

  useEffect(() => {
    const reopened = !prevActiveRef.current && active;
    prevActiveRef.current = active;
    if (challenge.url === "" || reopened) {
      setQROpen(false);
    }
  }, [active, challenge.url]);

  const cancel = () => {
    if (!active || canceling) {
      return;
    }
    setCanceling(true);
    api.client
      .cancelOpenVPNChallenge({
        endpointTag,
        challengeID: challenge.id,
      })
      .catch((error: unknown) => {
        if (!disposed.current) {
          showError(error);
        }
      })
      .finally(() => {
        if (!disposed.current) {
          setCanceling(false);
        }
      });
  };

  return (
    <>
      {challenge.message && (
        <p className="text-sm wrap-anywhere text-foreground">{challenge.message}</p>
      )}
      <div className="flex flex-col gap-2">
        {isHttpUrl(challenge.url) && (
          <Button
            className="w-full"
            nativeButton={false}
            render={<a href={challenge.url} target="_blank" rel="noreferrer" />}
          >
            <ExternalLink className="size-4" />
            {t("Open auth URL")}
          </Button>
        )}
        {challenge.url !== "" && (
          <Button
            type="button"
            variant="outline"
            className="w-full"
            aria-expanded={qrOpen}
            onClick={() => setQROpen((open) => !open)}
          >
            <QrCode className="size-4" />
            {t("Show auth URL QR code")}
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={cancel}
          disabled={!active || canceling}
        >
          {canceling && <Loader2 className="size-4 animate-spin" />}
          {t("Cancel")}
        </Button>
      </div>

      {qrOpen && challenge.url !== "" && (
        <div className="flex flex-col items-center gap-4 pt-1">
          <QRCode value={challenge.url} />
          <div className="flex w-full items-center gap-2 rounded-2xl bg-muted/60 px-3 py-2">
            <span dir="ltr" className="min-w-0 flex-1 truncate text-xs tabular-mono">
              {challenge.url}
            </span>
            <CopyButton value={challenge.url} />
          </div>
        </div>
      )}
    </>
  );
}

function ChallengeForm({
  active,
  endpointTag,
  challenge,
}: {
  active: boolean;
  endpointTag: string;
  challenge: OpenVPNChallenge;
}) {
  const api = useApi();
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const idPrefix = useId();
  const [phase, setPhase] = useState<"idle" | "submitting" | "submitted">("idle");
  const [canceling, setCanceling] = useState(false);
  const [username, setUsername] = useState(challenge.username);
  const [password, setPassword] = useState("");
  const [secret, setSecret] = useState("");
  const disposed = useRef(false);

  useEffect(() => {
    disposed.current = false;
    return () => {
      disposed.current = true;
    };
  }, []);

  const deadline = Number(challenge.deadline) * 1000;
  const [expiredState, setExpiredState] = useState(() => deadline > 0 && deadline <= Date.now());
  const now = useTick(1000, active && deadline > 0 && !expiredState);
  const expired = deadline > 0 && deadline <= now;
  if (expired !== expiredState) {
    setExpiredState(expired);
  }
  const submitting = phase === "submitting";
  const busy = !active || submitting || canceling;
  const kind = challenge.kind;
  const previousError = challenge.previousError;
  const allowAutoFocus = !isMobile && !isCoarsePointer();

  if (phase === "submitted") {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <Loader2 className="size-4 animate-spin" />
        <span>{t("Verifying")}</span>
      </div>
    );
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy || expired) {
      return;
    }
    setPhase("submitting");
    api.client
      .submitOpenVPNChallengeResponse({
        endpointTag,
        challengeID: challenge.id,
        username: kind === "credentials" ? username : "",
        password: kind === "credentials" ? password : "",
        secret,
      })
      .then(() => {
        if (!disposed.current) {
          setPhase("submitted");
        }
      })
      .catch((error: unknown) => {
        if (!disposed.current) {
          setPhase("idle");
          showError(error);
        }
      });
  };

  const cancel = () => {
    if (busy) {
      return;
    }
    setCanceling(true);
    api.client
      .cancelOpenVPNChallenge({
        endpointTag,
        challengeID: challenge.id,
      })
      .catch((error: unknown) => {
        if (!disposed.current) {
          showError(error);
        }
      })
      .finally(() => {
        if (!disposed.current) {
          setCanceling(false);
        }
      });
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={submit}>
      {previousError !== "" && <TunnelErrorAlert message={previousError} />}

      {(challenge.message || deadline > 0) && (
        <div className="flex items-start justify-between gap-3">
          {challenge.message && (
            <p className="min-w-0 text-sm wrap-anywhere text-foreground">{challenge.message}</p>
          )}
          {deadline > 0 && <Deadline deadline={deadline} now={now} />}
        </div>
      )}

      {kind === "credentials" && (
        <>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${idPrefix}-username`}>{t("Username")}</Label>
            <Input
              id={`${idPrefix}-username`}
              dir="ltr"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              autoComplete="off"
              autoFocus={allowAutoFocus && !username}
              disabled={busy || expired}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${idPrefix}-password`}>{t("Password")}</Label>
            <SecretInput
              id={`${idPrefix}-password`}
              value={password}
              onChange={setPassword}
              autoFocus={allowAutoFocus && Boolean(username)}
              disabled={busy || expired}
            />
          </div>
          {challenge.secretMessage && (
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${idPrefix}-secret`}>{challenge.secretMessage}</Label>
              {challenge.echo ? (
                <Input
                  id={`${idPrefix}-secret`}
                  dir="ltr"
                  value={secret}
                  onChange={(event) => setSecret(event.target.value)}
                  autoComplete="off"
                  disabled={busy || expired}
                />
              ) : (
                <SecretInput
                  id={`${idPrefix}-secret`}
                  value={secret}
                  onChange={setSecret}
                  disabled={busy || expired}
                />
              )}
            </div>
          )}
        </>
      )}

      {kind === "secret" && (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${idPrefix}-response`}>
            {challenge.secretMessage || t("Response")}
          </Label>
          {challenge.echo ? (
            <Input
              id={`${idPrefix}-response`}
              dir="ltr"
              value={secret}
              onChange={(event) => setSecret(event.target.value)}
              autoComplete="off"
              autoFocus={allowAutoFocus}
              disabled={busy || expired}
            />
          ) : (
            <SecretInput
              id={`${idPrefix}-response`}
              value={secret}
              onChange={setSecret}
              autoFocus={allowAutoFocus}
              disabled={busy || expired}
            />
          )}
        </div>
      )}

      <div className="flex flex-col gap-2 pt-1">
        <Button type="submit" className="w-full" disabled={busy || expired}>
          {submitting && <Loader2 className="size-4 animate-spin" />}
          {t("Submit")}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={cancel}
          disabled={busy}
        >
          {canceling && <Loader2 className="size-4 animate-spin" />}
          {t("Cancel")}
        </Button>
      </div>
    </form>
  );
}

function Deadline({ deadline, now }: { deadline: number; now: number }) {
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  const value = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return (
    <span
      dir="ltr"
      className={cn(
        "ms-auto shrink-0 text-xs font-semibold tabular-mono",
        seconds === 0 ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {value}
    </span>
  );
}

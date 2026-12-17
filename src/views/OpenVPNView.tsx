import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { AlertTriangle, ExternalLink, Loader2, QrCode, Route } from "lucide-react";

import { formatRelativeTime, isHttpUrl } from "@/api/format";
import { useStream } from "@/api/stream";
import { useApi, useIsMobile, useNow } from "@/app/context";
import { showError } from "@/app/errorStore";
import { useTick } from "@/app/hooks";
import { useI18n } from "@/app/i18n";
import { CopyButton } from "@/components/shared/CopyButton";
import { QRCode } from "@/components/shared/QRCode";
import { SecretInput } from "@/components/shared/SecretInput";
import { StreamStates } from "@/components/shared/StreamBanner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { OpenVPNChallenge, OpenVPNTunnelInfo } from "@/gen/daemon/started_service_pb";
import { cn } from "@/lib/utils";
import {
  DataRow,
  StatusDot,
  ToneBadge,
  ToolListSurface,
  ToolSection,
  ToolsPageHeader,
  type SemanticTone,
} from "./ToolsView";

const STATE_TONES: Record<string, SemanticTone> = {
  connecting: "medium",
  "auth-pending": "bad",
  connected: "good",
  error: "bad",
};

export function OpenVPNView(props: { tag: string }) {
  const api = useApi();
  const { t } = useI18n();
  const status = useStream(api.openVPN);
  const endpoint = status.data.endpoints.find((entry) => entry.endpointTag === props.tag);
  const challenge = endpoint?.state === "auth-pending" ? endpoint.challenge : undefined;

  const endpointError = endpoint?.error ?? "";
  useEffect(() => {
    if (endpointError !== "") {
      showError(endpointError);
    }
  }, [endpointError]);

  const stateTone = endpoint ? (STATE_TONES[endpoint.state] ?? "neutral") : "neutral";

  return (
    <div className="flex w-full flex-col gap-6">
      <ToolsPageHeader
        title={
          status.data.endpoints.length > 1 && props.tag !== ""
            ? `OpenVPN: ${props.tag}`
            : "OpenVPN"
        }
      />

      <StreamStates
        snapshot={status}
        loaded={status.data.loaded}
        empty={!endpoint}
        emptyIcon={Route}
        emptyMessage={t("Endpoint not found")}
      />

      {endpoint && (
        <div className="flex flex-col gap-6">
          {endpointError !== "" && (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" />
              <AlertDescription className="break-words text-destructive">
                {endpointError}
              </AlertDescription>
            </Alert>
          )}

          <ToolSection title={t("Status")}>
            <ToolListSurface>
              <DataRow
                label={t("State")}
                value={
                  <ToneBadge tone={stateTone}>
                    <StatusDot tone={stateTone} className="size-1.5" />
                    {endpoint.stateText}
                  </ToneBadge>
                }
              />
              {endpoint.state === "connected" && endpoint.tunnelInfo && (
                <TunnelDetails info={endpoint.tunnelInfo} />
              )}
            </ToolListSurface>
          </ToolSection>

          {challenge &&
            (challenge.kind === "open-url" ||
              challenge.kind === "credentials" ||
              challenge.kind === "secret") && (
              <ToolSection title={t("Authentication")}>
                <Card size="sm">
                  <CardContent className="flex flex-col gap-4">
                    {challenge.kind === "open-url" ? (
                      <AuthURLActions
                        key={`${endpoint.endpointTag}:${challenge.id}`}
                        endpointTag={endpoint.endpointTag}
                        challenge={challenge}
                      />
                    ) : (
                      <ChallengeForm
                        key={`${endpoint.endpointTag}:${challenge.id}`}
                        endpointTag={endpoint.endpointTag}
                        challenge={challenge}
                      />
                    )}
                  </CardContent>
                </Card>
              </ToolSection>
            )}
        </div>
      )}
    </div>
  );
}

function AuthURLActions({
  endpointTag,
  challenge,
}: {
  endpointTag: string;
  challenge: OpenVPNChallenge;
}) {
  const api = useApi();
  const { t } = useI18n();
  const [qrOpen, setQROpen] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const disposed = useRef(false);

  useEffect(() => {
    disposed.current = false;
    return () => {
      disposed.current = true;
    };
  }, []);

  const cancel = () => {
    if (canceling) {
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
      {challenge.message && <p className="text-sm text-foreground">{challenge.message}</p>}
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
          <Button type="button" variant="outline" className="w-full" onClick={() => setQROpen(true)}>
            <QrCode className="size-4" />
            {t("Show auth URL QR code")}
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={cancel}
          disabled={canceling}
        >
          {canceling && <Loader2 className="size-4 animate-spin" />}
          {t("Cancel")}
        </Button>
      </div>

      {challenge.url !== "" && (
        <Dialog open={qrOpen} onOpenChange={setQROpen}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>{t("Auth URL")}</DialogTitle>
              <DialogDescription className="sr-only">{challenge.url}</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col items-center gap-4">
              <QRCode value={challenge.url} />
              <div className="flex w-full items-center gap-2 rounded-2xl bg-muted/60 px-3 py-2">
                <span dir="ltr" className="min-w-0 flex-1 truncate text-xs tabular-mono">
                  {challenge.url}
                </span>
                <CopyButton value={challenge.url} />
              </div>
            </div>
            <DialogFooter>
              {isHttpUrl(challenge.url) && (
                <Button
                  nativeButton={false}
                  render={<a href={challenge.url} target="_blank" rel="noreferrer" />}
                >
                  <ExternalLink className="size-4" />
                  {t("Open auth URL")}
                </Button>
              )}
              <Button type="button" variant="outline" onClick={() => setQROpen(false)}>
                {t("Close")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

function TunnelDetails({ info }: { info: OpenVPNTunnelInfo }) {
  const { t, language } = useI18n();
  const now = useNow(30_000);
  const ipv4 = info.ipv4.filter(Boolean).join(", ");
  const ipv6 = info.ipv6.filter(Boolean).join(", ");
  const dns = info.dns.filter(Boolean).join(", ");

  return (
    <>
      {info.server && <DataRow label={t("Server")} value={info.server} mono ltr />}
      {info.network && <DataRow label={t("Network")} value={info.network} mono ltr />}
      {info.cipher && <DataRow label={t("Cipher")} value={info.cipher} mono ltr />}
      {ipv4 && <DataRow label={t("IPv4")} value={ipv4} mono ltr />}
      {ipv6 && <DataRow label={t("IPv6")} value={ipv6} mono ltr />}
      {dns && <DataRow label={t("DNS")} value={dns} mono ltr />}
      {info.mtu > 0 && <DataRow label={t("MTU")} value={String(info.mtu)} mono ltr />}
      {info.connectedSince > 0n && (
        <DataRow
          label={t("Connected")}
          value={formatRelativeTime(Number(info.connectedSince) * 1000, now, language)}
        />
      )}
    </>
  );
}

function ChallengeForm({
  endpointTag,
  challenge,
}: {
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
  const now = useTick(1000, deadline > 0 && !expiredState);
  const expired = deadline > 0 && deadline <= now;
  if (expired !== expiredState) {
    setExpiredState(expired);
  }
  const submitting = phase === "submitting";
  const busy = submitting || canceling;
  const kind = challenge.kind;

  const previousError = challenge.previousError;
  useEffect(() => {
    if (previousError !== "") {
      showError(previousError);
    }
  }, [previousError]);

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
      {previousError !== "" && (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertDescription className="break-words text-destructive">
            {previousError}
          </AlertDescription>
        </Alert>
      )}

      {(challenge.message || deadline > 0) && (
        <div className="flex items-start justify-between gap-3">
          {challenge.message && <p className="text-sm text-foreground">{challenge.message}</p>}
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
              autoFocus={!isMobile && !username}
              disabled={busy || expired}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${idPrefix}-password`}>{t("Password")}</Label>
            <SecretInput
              id={`${idPrefix}-password`}
              value={password}
              onChange={setPassword}
              autoFocus={!isMobile && Boolean(username)}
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
              autoFocus={!isMobile}
              disabled={busy || expired}
            />
          ) : (
            <SecretInput
              id={`${idPrefix}-response`}
              value={secret}
              onChange={setSecret}
              autoFocus={!isMobile}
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
